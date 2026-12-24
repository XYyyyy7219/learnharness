"use client";

import { memo, startTransition, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { type PluginConfig } from "streamdown";
import { MessageResponse, streamdownPlugins } from "./ai-elements/message";
import { cachedMath } from "./transcript-math";
import type { SessionScrollContext } from "./session-navigation";
import { pendingText } from "./session-find-history";

function newCache() {
	const heights = new Map<string, { length: number; height: number }>();
	return {
		plugins: { ...streamdownPlugins, math: cachedMath() } as PluginConfig,
		height(id: string, length: number, estimate?: number) {
			const measured = heights.get(id);
			return measured?.length === length ? measured.height : estimate ?? Math.min(32000, 32 * Math.ceil(length / 44));
		},
		measure(id: string, length: number, height: number) {
			if (height < 1) return;
			heights.set(id, { length, height });
			if (heights.size > 1024) heights.delete(heights.keys().next().value!);
		},
	};
}

// Only reusable display data survives a switch. Do not retain a Chat,
// detached DOM, plugin actions, the live stream or a server-side cache.
export function recentTranscripts() {
	const recent = new Map<string, ReturnType<typeof newCache>>();
	return (chat: string) => {
		const value = recent.get(chat) ?? newCache();
		recent.delete(chat);
		recent.set(chat, value);
		if (recent.size > 3) recent.delete(recent.keys().next().value!);
		return value;
	};
}
const recent = recentTranscripts();

export function transcriptWindow(chat: string, scroll: RefObject<SessionScrollContext | null>) {
	const cache = typeof document === "undefined" ? newCache() : recent(chat);
	const waiting = new Map<Element, () => void>();
	const groups = new Map<string, Set<() => void>>();
	let observer: IntersectionObserver | undefined;
	let sizes: ResizeObserver | undefined;
	const measurements = new Map<Element, (height: number) => void>();
	// Keep a short trail for scrolling back. Evict only inert prose, never
	// the live turn, plugin UI, a focused control or an active selection.
	const trail = new Map<HTMLElement, () => void>();
	const nearby = new Set<Element>();
	let viewport: IntersectionObserver | undefined;
	const prune = () => {
		if (trail.size <= 48) return;
		for (const [row, retire] of trail) {
			if (trail.size <= 48) break;
			const doc = row.ownerDocument;
			const selection = doc.getSelection();
			if (nearby.has(row) || row.contains(doc.activeElement) ||
				(selection && !selection.isCollapsed && selection.containsNode(row, true)) ||
				row.matches(".lh-source-highlight") || row.querySelector("details[open], input, textarea, iframe, canvas, video, [contenteditable=true]")) continue;
			trail.delete(row);
			retire();
		}
	};
	const activate = new Map<Element, () => void>();
	return {
		...cache,
		mountRow(element: HTMLElement, show: () => void, retire: () => void) {
			if (typeof IntersectionObserver === "undefined") { show(); return; }
			const visit = () => {
				trail.delete(element);
				trail.set(element, retire);
				show();
			};
			activate.set(element, visit);
			viewport ??= new IntersectionObserver(entries => {
				startTransition(() => {
					for (const entry of entries) {
						if (entry.isIntersecting && activate.has(entry.target)) {
							nearby.add(entry.target);
							activate.get(entry.target)!();
						} else nearby.delete(entry.target);
					}
					prune();
				});
			}, { root: scroll.current?.scrollRef.current, rootMargin: "900px 0px" });
			viewport.observe(element);
			element.addEventListener("lh:reveal-passage", visit);
			return () => {
				element.removeEventListener("lh:reveal-passage", visit);
				activate.delete(element);
				trail.delete(element);
				nearby.delete(element);
				viewport?.unobserve(element);
				if (!activate.size) viewport?.disconnect();
			};
		},
		watch(element: HTMLElement, reveal: () => void, text: string) {
			if (typeof IntersectionObserver === "undefined") { reveal(); return; }
			// Selection offsets are relative to the full native message.
			const source = element.dataset.sourceMessageId;
			const group = (source && groups.get(source)) || new Set<() => void>();
			if (source) groups.set(source, group);
			group.add(reveal);
			const revealMessage = () => { for (const show of group) show(); };
			waiting.set(element, revealMessage);
			pendingText.set(element, { text, learner: false });
			observer ??= new IntersectionObserver(entries => {
				startTransition(() => {
					for (const entry of entries) if (entry.isIntersecting) waiting.get(entry.target)?.();
				});
			}, { root: scroll.current?.scrollRef.current, rootMargin: "700px 0px" });
			observer.observe(element);
			element.addEventListener("lh:reveal-passage", revealMessage);
			return () => {
				element.removeEventListener("lh:reveal-passage", revealMessage);
				group.delete(reveal);
				if (source && !group.size) groups.delete(source);
				waiting.delete(element);
				pendingText.delete(element);
				observer?.unobserve(element);
				if (!waiting.size) observer?.disconnect();
			};
		},
		track(element: HTMLElement, key: string, length: number) {
			if (typeof ResizeObserver === "undefined") return;
			sizes ??= new ResizeObserver(entries => {
				for (const entry of entries) measurements.get(entry.target)?.(entry.contentRect.height);
			});
			measurements.set(element, height => cache.measure(key, length, height));
			sizes.observe(element);
			return () => {
				measurements.delete(element);
				sizes?.unobserve(element);
				if (!measurements.size) sizes?.disconnect();
			};
		},
	};
}

// A single stable element per historical text row. It remains addressable
// by native message ID and reading key even while its children are absent.
export function HistoryRow({ view, readingKey, anchor, sourceId, text, children }: {
	view: ReturnType<typeof transcriptWindow>; readingKey: string; text: string;
	anchor?: string; sourceId?: string; children: () => ReactNode;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const learner = !sourceId;
	const heightKey = "row:" + readingKey;
	const length = text.length;
	const [placeholder, setPlaceholder] = useState<number | undefined | null>(undefined);
	const visible = placeholder === null;
	useEffect(() => {
		const row = ref.current!;
		return view.mountRow(row, () => setPlaceholder(null), () => setPlaceholder(view.height(heightKey, length)));
	}, [view, heightKey, length]);
	useEffect(() => {
		const row = ref.current!;
		if (visible) return view.track(row, heightKey, length);
		pendingText.set(row, { text, learner });
		return () => { pendingText.delete(row); };
	}, [view, visible, text, learner, heightKey, length]);
	const estimate = Math.min(32000, (learner ? 52 : 38) + (learner ? 24 : 32) * Math.ceil(length / 44));
	return <div ref={ref} id={anchor} data-reading-key={readingKey} data-source-message-id={sourceId}
		data-transcript-entry-text="" data-transcript-row="" data-learner-passage={learner ? "" : undefined}
		data-testid={learner ? "user-message" : undefined} aria-busy={!visible || undefined}
		className={learner ? "flow-root" : "lh-source-passage group is-assistant flex w-full flex-col gap-2"}>
		{visible ? children() : <div data-pending-passage="" style={{ height: placeholder ?? view.height(heightKey, length, estimate) }} />}
	</div>;
}

// Keep the original anchor even for distant history. Once visited, leave
// the content mounted for selection, scrolling back and interactive charts.
export const TranscriptPassage = memo(function TranscriptPassage({
	view, readingKey, sourceId, anchor, defer, streaming, text,
}: {
	view: ReturnType<typeof transcriptWindow>;
	readingKey?: string; sourceId?: string; anchor?: string; defer: boolean; streaming: boolean; text?: string;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const length = text?.length ?? 0;
	const [ready, setReady] = useState(!defer || !readingKey || !length);
	const pending = !ready && defer && !streaming && !!readingKey && !!length;
	useEffect(() => {
		const element = ref.current;
		if (!element || !readingKey) return;
		if (pending) return view.watch(element, () => setReady(true), text!);
		if (!streaming) return view.track(element, readingKey, length);
	}, [pending, view, readingKey, length, streaming, text]);

	return <div ref={ref} id={anchor} data-reading-key={readingKey} data-source-message-id={sourceId}
		className="lh-source-passage" data-transcript-entry-text="" aria-busy={pending || undefined}>
		{pending ? <div data-pending-passage="" style={{ height: view.height(readingKey, length) }} />
			: <MessageResponse plugins={streaming ? streamdownPlugins : view.plugins} streaming={streaming}>{text}</MessageResponse>}
	</div>;
});
