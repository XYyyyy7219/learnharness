"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpenText, ExternalLink, X } from "lucide-react";
import { resolvePassage, sectionPlan, sectionVersions, textbookPages, type LearningIndex, type LearningOutline,
	type LessonLink, type OutlineRow, type PluginSurfaceTarget } from "@/src/core";
import type { DirectoryNavigation } from "./learning-directory";
import { findSurfaceBoundary } from "./plugin-surface-targets";
import { MessageResponse } from "./ai-elements/message";
import { transcriptActionAnchor, TRANSCRIPT_QUIET_ACTION_INK } from "./transcript-entry-actions";
import { Button } from "./ui/button";

type Source = { row: OutlineRow; link: LessonLink };
type Picked = { partId: string; anchor: HTMLElement };
const SECTION = ["native-section"] as const;
const action = "rounded p-2 text-left text-sm hover:bg-accent disabled:opacity-50";

// Never use chapter titles, graph node IDs or projected row numbers to recover a link.
export function lessonSources(index: LearningIndex, outline: LearningOutline) {
	const byPart = new Map<string, Source[]>();
	let current: OutlineRow | undefined;
	for (const row of outline.rows) for (const link of row.links) {
		if (link.hidden || !resolvePassage(index, link.target)) continue;
		const { partId } = link.target;
		const entries = byPart.get(partId) ?? [];
		entries.push({ row, link });
		byPart.set(partId, entries);
		if (link.id === index.current) current = row;
	}
	return { byPart, current };
}

export const EntryContext = createContext<{
	byPart: Map<string, Source[]>;
	pick(value: Picked): void;
} | null>(null);

export function PassageAction({ partId }: { partId: string }) {
	const context = useContext(EntryContext);
	if (!context?.byPart.has(partId)) return null;
	return <Button type="button" variant="ghost" size="icon-xs" className={TRANSCRIPT_QUIET_ACTION_INK}
		title="讲解导航" aria-label="讲解导航" data-testid="lesson-actions" aria-haspopup="dialog"
		onClick={event => context.pick({ partId, anchor: transcriptActionAnchor(event.currentTarget) })}>
		<BookOpenText className="size-3.5" aria-hidden />
	</Button>;
}

export function PassageMenu({ picked, nav, close, openSection }: {
	picked: Picked; nav: DirectoryNavigation; close(): void; openSection(row: OutlineRow): void;
}) {
	const box = useRef<HTMLDivElement>(null);
	const [point, setPoint] = useState({ left: 0, top: 0 });
	const { anchor, partId } = picked;
	const sources = useContext(EntryContext)?.byPart.get(partId);
	useLayoutEffect(() => {
		const root = box.current;
		if (!root || !anchor.isConnected) { close(); return; }
		const rect = anchor.getBoundingClientRect();
		setPoint({ left: Math.max(8, Math.min(rect.left - root.offsetWidth - 6, innerWidth - root.offsetWidth - 8)),
			top: Math.max(8, Math.min(rect.top, innerHeight - root.offsetHeight - 8)) });
		root.focus({ preventScroll: true });
		const signal = new AbortController();
		const outside = (event: Event) => {
			if (event.target instanceof Node && !root.contains(event.target)) close();
		};
		for (const name of ["pointerdown", "scroll", "focusin"]) document.addEventListener(name, outside, { capture: true, signal: signal.signal });
		window.addEventListener("resize", close, { signal: signal.signal });
		return () => signal.abort();
	}, [anchor, close, sources]);
	if (!sources) return null;
	return createPortal(<div ref={box} tabIndex={-1} role="dialog" aria-label="讲解导航" style={point}
		className="fixed z-[100] max-h-[65vh] w-64 max-w-[95vw] overflow-y-auto rounded-xl border bg-background p-2 text-foreground shadow-xl outline-none"
		onKeyDown={e => {
			e.stopPropagation();
			if (e.key === "Escape") { e.preventDefault(); close(); anchor.focus({ preventScroll: true }); }
		}}>
		<button type="button" className="float-right rounded p-1 hover:bg-accent" aria-label="关闭讲解导航" onClick={close}><X className="size-4" /></button>
		{sources.map(({ row, link }) => {
			const pages = textbookPages(link, resolvePassage(nav.index, link.target)?.text);
			const plan = sectionPlan(row);
			return <section key={link.id} className="flex flex-col">
				<strong className="px-2 py-1 text-xs text-muted-foreground">{row.title}</strong>
				{pages.map(page => <button key={page.file + ":" + page.page} className={action} onClick={() => { close(); nav.textbook.show(page); }}>
					查看教材 · PDF {page.page} {pages.length > 1 && page.name}
				</button>)}
				<button className={action} disabled={!resolvePassage(nav.index, plan?.target)} onClick={() => { close(); openSection(row); }}>
					{plan?.overview ? "查看路线与首讲" : "查看小节计划"}
				</button>
				<button className={action} onClick={() => { close(); nav.locateLink(link.id, false); }}>在目录中显示</button>
				<button className={action} disabled={nav.damaged} onClick={() => { close(); nav.locateLink(link.id, true); }}>调整归属与教材页</button>
			</section>;
		})}
	</div>, document.body);
}

/** Only the open tab is remembered. Reopen on the current section after a restart.
 * An explicit history selection belongs to this visit, not the agent's position. */
export function useLessonWorkspace(nav: DirectoryNavigation, target?: PluginSurfaceTarget, openReader?: () => boolean) {
	const { current, byPart } = useMemo(() => lessonSources(nav.index, nav.outline), [nav.index, nav.outline]);
	const [picked, pick] = useState<Picked>();
	const close = useCallback(() => pick(undefined), []);
	const entryContext = useMemo(() => ({ byPart, pick }), [byPart]);
	const [view, setView] = useState<{ root: HTMLElement; rowId?: string }>();
	const live = useRef<HTMLElement | null>(null);
	const attach = useCallback((explicit: boolean, rowId?: string) => {
		const boundary = findSurfaceBoundary(target), panel = boundary?.rightPanel;
		const slot = panel?.region.querySelector("[data-right-panel-mounts]");
		if (!boundary || !panel || !slot?.isConnected || boundary.signal.aborted) return false;
		if (live.current) {
			if (explicit) {
				setView({ root: live.current, rowId });
				panel.revealEntry("lesson-section");
			}
			return true;
		}
		const root = document.createElement("div");
		root.className = "flex min-h-0 min-w-0 flex-1 flex-col outline-none";
		root.tabIndex = -1;
		root.dataset.rightPanelEntry = "";
		slot.append(root);
		live.current = root;
		const dispose = () => {
			boundary.signal.removeEventListener("abort", dispose);
			panel.remove("lesson-section", false);
			root.remove();
			if (live.current === root) { live.current = null; setView(undefined); }
		};
		boundary.signal.addEventListener("abort", dispose, { once: true });
		const opener = document.activeElement;
		panel.attachRemembered({ id: "lesson-section", title: "小节计划", root,
			opener: explicit && opener instanceof HTMLElement ? opener : null,
			close() { panel.forgetIntent(SECTION); dispose(); },
		}, { id: SECTION }, explicit);
		setView({ root, rowId });
		if (explicit) panel.revealEntry("lesson-section");
		return true;
	}, [target]);

	const attempted = useRef<PluginSurfaceTarget | undefined>(undefined);
	useEffect(() => {
		const boundary = findSurfaceBoundary(target), panel = boundary?.rightPanel;
		if (!panel || !boundary) return;
		const restore = () => {
			if (boundary.signal.aborted || !panel.isLayoutReady()) return;
			const saved = panel.getLayout().entries;
			if (saved.some(e => e.id[0] === "native-section") && !live.current) attach(false);
			if (saved.some(e => e.id[0] === "native-pdf") && attempted.current !== target && openReader
				&& !panel.getSnapshot().entries.some(e => e.identity?.[0] === "native-pdf")) {
				attempted.current = target;
				if (!openReader()) attempted.current = undefined;
			}
		};
		const off = panel.subscribe(restore);
		restore();
		return off;
	}, [attach, target, openReader]);
	const openSection = (row?: OutlineRow) => {
		if (!attach(true, row && row !== current ? row.id : undefined)) {
			const source = row ?? current;
			const link = source && sectionPlan(source);
			if (link) nav.go(link.target);
		}
	};
	const selected = view?.rowId ? nav.outline.rows.find(row => row.id === view.rowId) : current;
	const panels = <>
		{picked && <PassageMenu picked={picked} nav={nav} close={close} openSection={openSection} />}
		{view && createPortal(<SectionContent key={selected?.id} nav={nav} row={selected} historical={!!view.rowId}
			follow={() => openSection()} />, view.root)}
	</>;
	return { current, entryContext, panels, openSection };
}

function SectionContent({ row, nav, historical, follow }: {
	row?: OutlineRow; nav: DirectoryNavigation; historical: boolean; follow(): void;
}) {
	const [revision, setRevision] = useState("");
	const versions = row ? sectionVersions(row) : [];
	const selected = row && (revision ? versions.find(link => link.id === revision) : sectionPlan(row));
	const text = resolvePassage(nav.index, selected?.target)?.text;
	return <article className="flex min-h-0 flex-1 flex-col" data-testid="section-tab">
		<header className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
			<b className="mr-auto">{historical ? "回看" : "当前"} · {row?.title ?? "小节计划"}</b>
			{historical && <button className="text-primary" onClick={follow}>跟随当前</button>}
			{versions.length > 1 && <select className="max-w-full rounded border bg-background p-1" aria-label="小节计划版本" value={revision}
				onChange={event => setRevision(event.target.value)}>
				<option value="">目录默认</option>
				{versions.map((link, i) => <option key={link.id} value={link.id}>{i ? "修订 " + i : "初始计划"}</option>)}
			</select>}
			{selected && text && <button className="inline-flex items-center gap-1 text-primary" onClick={() => nav.go(selected.target)}>
				查看原文<ExternalLink className="size-3" />
			</button>}
		</header>
		<div key={selected?.id} className="min-h-0 flex-1 overflow-auto p-4 [overflow-wrap:anywhere]">
			{selected?.overview && <p className="mb-3 text-xs text-muted-foreground">这节的原计划和首讲保存在同一段。</p>}
			{text ? <MessageResponse streaming={false}>{text}</MessageResponse> :
				<p className="text-sm text-muted-foreground">没有找到可核实的小节计划，可在目录中补建或修复关联。</p>}
		</div>
	</article>;
}
