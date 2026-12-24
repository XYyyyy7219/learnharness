"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from "lucide-react";
import { kbdEventForAction, stepSessionMatch } from "@/src/core";
import {
	sameSessionRange, sessionMatches, sessionRangeIdentity, type SessionRangeIdentity, type SessionMatch,
} from "@/components/session-find-dom";
import { scrollSessionTarget, type SessionScrollContext } from "@/components/session-navigation";
import { prepareHistory } from "./session-find-history";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { hasLegacyInteractionForeground, isInteractionScopeEligible } from "./plugin-input-focus";
import { rightPanelOrigin } from "./right-panel-state";

export const SESSION_FIND_HIGHLIGHT = "lh-session-find";
export const SESSION_FIND_ACTIVE_HIGHLIGHT = "lh-session-find-active";

/** ::highlight() rules live OUTSIDE globals.css on purpose: the PostCSS/
 *  Tailwind v4 pipeline rejects the Custom Highlight pseudo-element as a
 *  parse error, which downed the whole stylesheet. A tiny <style> element,
 *  injected once on first client mount, ships them verbatim. */
const FIND_STYLE_ID = "lh-session-find-style";
export function injectFindStyles(): void {
	if (document.getElementById(FIND_STYLE_ID)) return;
	const style = document.createElement("style");
	style.id = FIND_STYLE_ID;
	style.textContent = `
::highlight(${SESSION_FIND_HIGHLIGHT}) { background-color: color-mix(in oklab, var(--primary) 25%, transparent); }
::highlight(${SESSION_FIND_ACTIVE_HIGHLIGHT}) { background-color: var(--primary); color: var(--primary-foreground); }`;
	document.head.appendChild(style);
}

export function clearSessionFindHighlights(): void {
	if (typeof CSS === "undefined") return;
	CSS.highlights?.delete(SESSION_FIND_HIGHLIGHT);
	CSS.highlights?.delete(SESSION_FIND_ACTIVE_HIGHLIGHT);
}

function publishHighlights(ranges: readonly SessionMatch[], index: number): void {
	if (typeof CSS === "undefined" || !CSS.highlights || typeof Highlight === "undefined") return;
	// Avoid a huge argument spread when a short query matches many times.
	const all = new Highlight();
	for (const range of ranges) if (!("row" in range)) all.add(range);
	CSS.highlights.set(SESSION_FIND_HIGHLIGHT, all);
	const active = new Highlight();
	active.priority = 1;
	const current = ranges[index];
	if (current && !("row" in current)) active.add(current);
	CSS.highlights.set(SESSION_FIND_ACTIVE_HIGHLIGHT, active);
}

/** One-Esc law: a surfaced menu/dialog/cheat sheet outranks this non-modal
 * bar, regardless of where focus happened to be left. Closed Radix exits
 * must not block Find once they have stopped being a surfaced layer. */
export function sessionFindHasForegroundLayer(doc: Document, scope?: HTMLElement | null): boolean {
	return hasLegacyInteractionForeground(doc, scope);
}

/** Mounted for the lifetime of ONE Chat (which is keyed by chatId). Closing
 * keeps the query/reading position; changing sessions resets all local state.
 * The bar lives outside scopeRef, so it never finds its own query or count. */
export function SessionFind({ scopeRef, scrollContextRef }: {
	scopeRef: RefObject<HTMLDivElement | null>;
	scrollContextRef: RefObject<SessionScrollContext | null>;
}) {
	const controller = useOptionalInteractionLayers();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [result, setResult] = useState({ query: "", index: -1, count: 0 });
	const preparing = query !== result.query;
	useEffect(injectFindStyles, []);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const previousFocus = useRef<HTMLElement | null>(null);
	const move = useRef<((direction: 1 | -1) => void) | null>(null);
	const indexRef = useRef(-1);
	const identityRef = useRef<SessionRangeIdentity | null>(null);
	const lastQueryRef = useRef<string | null>(null);

	const close = useCallback(() => {
		clearSessionFindHighlights();
		setOpen(false);
		if (isInteractionScopeEligible(previousFocus.current, controller)) previousFocus.current!.focus({ preventScroll: true });
	}, [controller]);

	useEffect(() => {
		const onFind = () => {
			if (!isInteractionScopeEligible(scopeRef.current, controller)) return;
			if (!open) previousFocus.current = document.activeElement as HTMLElement | null;
			setOpen(true);
			// A second Mod+F focuses/selects the retained query, not a second bar.
			if (open) { inputRef.current?.focus({ preventScroll: true }); inputRef.current?.select(); }
		};
		window.addEventListener(kbdEventForAction("find"), onFind);
		return () => window.removeEventListener(kbdEventForAction("find"), onFind);
	}, [open, controller, scopeRef]);

	useEffect(() => {
		if (!open || !isInteractionScopeEligible(scopeRef.current, controller)) return;
		inputRef.current?.focus({ preventScroll: true });
		inputRef.current?.select();
		const onEscape = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || rightPanelOrigin(event.target) || controller?.isEscapeOwned(event) || !isInteractionScopeEligible(scopeRef.current, controller)) return;
			controller?.claimEscape(event);
			event.preventDefault();
			event.stopPropagation();
			close();
		};
		document.addEventListener("keydown", onEscape);
		return () => document.removeEventListener("keydown", onEscape);
	}, [open, close, controller, scopeRef]);

	useEffect(() => {
		if (!open || !scopeRef.current) return;
		const scope = scopeRef.current;
		let frame: number | null = null;
		let settle = 0;
		let first = lastQueryRef.current !== query;
		let prepared = !query;
		let retry: number | null = null;
		const refresh = (direction?: 1 | -1) => {
			if (!prepared) return;
			let ranges = sessionMatches(scope, query);
			let index = retry ?? (first ? 0 : ranges.findIndex((range) => !("row" in range) && sameSessionRange(range, identityRef.current)));
			if (index < 0) index = Math.max(0, Math.min(indexRef.current, ranges.length - 1));
			if (direction !== undefined && !first) index = stepSessionMatch(index, ranges.length, direction);
			const jump = first || direction !== undefined || retry !== null;
			retry = null;
			first = false;
			lastQueryRef.current = query;
			// Only the requested result needs live markup. An estimated hit
			// must survive the real displayed-text matcher before we move.
			const candidate = ranges[index];
			if (jump && candidate && "row" in candidate) {
				const { row, ordinal } = candidate;
				flushSync(() => row.dispatchEvent(new Event("lh:reveal-passage")));
				ranges = sessionMatches(scope, query);
				const exact = ranges.filter(hit => !("row" in hit) && row.contains(hit.startContainer))[ordinal];
				if (exact) index = ranges.indexOf(exact);
				else if (ranges.length && !row.hasAttribute("aria-busy")) {
					// A formatting token disappeared on render. Continue on the
					// next frame instead of jumping to a different unverified row.
					retry = (Math.min(index, ranges.length) + (direction === -1 ? -1 : 0) + ranges.length) % ranges.length;
					schedule();
					return;
				}
			}
			if (!ranges.length) index = -1;
			const current = ranges[index];
			indexRef.current = index;
			identityRef.current = current && !("row" in current) ? sessionRangeIdentity(current) : null;
			setResult((old) => old.query === query && old.index === index && old.count === ranges.length ? old : { query, index, count: ranges.length });
			publishHighlights(ranges, index);
			if (jump && current && !("row" in current)) {
				const align = () => {
					if (scope.contains(current.startContainer)) scrollSessionTarget(current, scope, scrollContextRef.current, { revealMathX: true });
				};
				align();
				window.clearTimeout(settle);
				settle = window.setTimeout(align, 180);
			}
		};
		move.current = refresh;
		const schedule = () => {
			if (!prepared || frame !== null) return;
			frame = window.requestAnimationFrame(() => { frame = null; refresh(); });
		};
		const cancel = query ? prepareHistory(scope, query, () => { prepared = true; schedule(); }) : undefined;
		if (!query) schedule();
		const interrupt = () => window.clearTimeout(settle);
		scope.addEventListener("wheel", interrupt, { passive: true });
		scope.addEventListener("pointerdown", interrupt);
		const observer = new MutationObserver(schedule);
		observer.observe(scope, { subtree: true, childList: true, characterData: true, attributes: true,
			attributeFilter: ["hidden", "style", "class", "data-state", "aria-expanded"] });
		window.addEventListener("resize", schedule);
		return () => {
			cancel?.();
			interrupt();
			scope.removeEventListener("wheel", interrupt);
			scope.removeEventListener("pointerdown", interrupt);
			move.current = null;
			observer.disconnect();
			window.removeEventListener("resize", schedule);
			if (frame !== null) window.cancelAnimationFrame(frame);
			clearSessionFindHighlights();
		};
	}, [open, query, scopeRef, scrollContextRef]);

	// Also clear on a session switch when Find was already closed.
	useEffect(() => clearSessionFindHighlights, []);

	const step = (direction: 1 | -1) => move.current?.(direction);

	if (!open) return null;
	const buttonClass = "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40";
	return (
		<div
			role="search"
			aria-label="会话内查找"
			data-testid="session-find"
			className="lh-no-drag flex h-10 shrink-0 items-center gap-2 border-b border-border px-6 font-ui text-sm"
			onKeyDown={(event) => {
				if (event.key === "Enter") {
					event.stopPropagation(); // NEVER reach question/global Enter submits.
					if ((event.target as HTMLElement).tagName !== "INPUT" || event.nativeEvent.isComposing) return;
					event.preventDefault();
					step(event.shiftKey ? -1 : 1);
				} else if (event.key === "Escape") {
					if (!isInteractionScopeEligible(inputRef.current, controller)) return;
					controller?.claimEscape(event);
					event.preventDefault();
					event.stopPropagation();
					close();
				}
			}}
		>
			<SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
			<input
				ref={inputRef}
				aria-label="在会话内查找"
				placeholder="在会话内查找…"
				value={query}
				onChange={(event) => setQuery(event.target.value)}
				spellCheck={false}
				className="lh-input min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
			/>
			<output aria-live="polite" data-testid="session-find-count" className="shrink-0 text-xs tabular-nums text-muted-foreground">
				{!query ? "" : preparing ? "正在查找…" : `${result.index + 1}/${result.count}`}
			</output>
			<button type="button" aria-label="上一处匹配" title="上一处匹配（Shift+Enter）" className={buttonClass}
				disabled={preparing || !result.count} onMouseDown={(event) => event.preventDefault()} onClick={() => step(-1)}>
				<ChevronUpIcon className="size-4" aria-hidden />
			</button>
			<button type="button" aria-label="下一处匹配" title="下一处匹配（Enter）" className={buttonClass}
				disabled={preparing || !result.count} onMouseDown={(event) => event.preventDefault()} onClick={() => step(1)}>
				<ChevronDownIcon className="size-4" aria-hidden />
			</button>
			<button type="button" aria-label="关闭查找" title="关闭查找（Esc）" className={buttonClass} onClick={close}>
				<XIcon className="size-4" aria-hidden />
			</button>
		</div>
	);
}
