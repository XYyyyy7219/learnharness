"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { lessonLabel, resolvePassage, sameTextbookPage, textbookPage, textbookPages, type TextbookPage,
	type LearningIndex, type LearningOutline, type LessonLink, type OutlineEdit, type Passage } from "@/src/core";

const readerSelector = '[data-session-plugin-panel-expanded][data-plugin-shortcut-owner="pdf-reader"] .pdf-reader';
const small = "rounded px-2 py-1 text-xs hover:bg-accent disabled:opacity-50";

interface Source {
	session: string;
	getSnapshot(): (TextbookPage & { printed?: string }) | undefined;
	subscribe(fn: () => void): () => void;
}

export interface TextbookSurface {
	readerPanel?: RefObject<HTMLDivElement | null>;
	openTextbook?: () => boolean;
}

export function useTextbookNavigation(chatId: string, surface: TextbookSurface, setOpen: (value: boolean) => void,
	setNotice: (value: string) => void) {
	const [source, setSource] = useState<Source>();
	const pending = useRef<AbortController | undefined>(undefined);
	const { readerPanel, openTextbook } = surface;
	useEffect(() => {
		const host = readerPanel?.current;
		if (!host) return;
		const receive = (event: Event) => {
			if (!(event instanceof CustomEvent) || !(event.target instanceof HTMLElement)
				|| !event.target.matches(readerSelector) || !event.target.getClientRects().length) return;
			const view = event.detail as Source;
			if (view?.session !== chatId || typeof view.subscribe !== "function" || typeof view.getSnapshot !== "function"
				|| !textbookPage(view.getSnapshot())) return;
			event.preventDefault();
			pending.current?.abort();
			setNotice("");
			setSource(view);
			setOpen(true);
		};
		host.addEventListener("lh:pdf-lessons", receive);
		return () => {
			pending.current?.abort();
			host.removeEventListener("lh:pdf-lessons", receive);
		};
	}, [readerPanel, chatId, setOpen, setNotice]);

	function show(page: TextbookPage) {
		pending.current?.abort();
		const host = readerPanel?.current;
		if (!host) return;
		setNotice("");
		const deliver = () => {
			const reader = host.querySelector<HTMLElement>(readerSelector);
			if (!reader) return false;
			const accepted = !reader.dispatchEvent(new CustomEvent("lh:pdf-jump", {
				cancelable: true, detail: { session: chatId, source: JSON.stringify(page) },
			}));
			if (accepted) { setSource(undefined); setOpen(false); }
			else setNotice("阅读器暂不支持定位，请检查插件版本。");
			return true;
		};
		if (deliver()) return;
		if (!openTextbook?.()) { setNotice("请先启用 PDF 阅读器，再打开教材。"); return; }
		// Opening a collapsed or absent panel mounts its plugin asynchronously.
		const request = pending.current = new AbortController();
		const observer = new MutationObserver(() => { if (deliver()) request.abort(); });
		const timer = window.setTimeout(() => {
			request.abort();
			setNotice("阅读器未展开，请加宽窗口或重新打开阅读器。");
		}, 4000);
		request.signal.addEventListener("abort", () => { observer.disconnect(); window.clearTimeout(timer); }, { once: true });
		observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-session-plugin-panel-expanded"] });
		if (deliver()) request.abort();
	}
	return { source, show, clear() { pending.current?.abort(); setSource(undefined); } };
}

interface LessonActions {
	go(target: Passage): void;
	save(edit: OutlineEdit): Promise<boolean>;
	saving: boolean;
	damaged: boolean;
}

function pageEdit(type: "attach-page" | "detach-page", id: string, link: LessonLink, page: TextbookPage): OutlineEdit {
	return { type, id, linkId: link.id, page, partId: link.target.partId, signature: link.target.signature };
}

function Unlink({ onRemove, disabled }: { onRemove(): void; disabled: boolean }) {
	const [confirm, setConfirm] = useState(false);
	return <button type="button" disabled={disabled} className={small} onBlur={() => setConfirm(false)}
		onClick={() => confirm ? onRemove() : setConfirm(true)}>{confirm ? "确认解除" : "解除"}</button>;
}

export function TextbookChips({ rowId, link, text, manage, actions, show }: {
	rowId: string; link: LessonLink; text?: string; manage: boolean; actions: LessonActions; show(page: TextbookPage): void;
}) {
	const pages = useMemo(() => textbookPages(link, text), [link, text]);
	if (!pages.length) return null;
	const multipleBooks = pages.some(p => p.file !== pages[0]!.file);
	return <div className="mb-1 flex flex-wrap gap-1 pl-2">
		{pages.map(page => <span key={page.file + page.page} className="inline-flex max-w-full items-center gap-1 text-xs">
			<button type="button" disabled={!text} data-testid="textbook-page" title={[page.name, "PDF 第 " + page.page + " 页", page.file.slice(0, 8)].filter(Boolean).join(" · ")}
				onClick={() => show(page)} className="max-w-full truncate rounded border border-primary/25 px-1.5 py-0.5 text-primary hover:bg-primary/10 disabled:opacity-50">
				{link.pages === undefined ? "引用 · " : ""}PDF {page.page}
				{multipleBooks && " · " + (page.name || page.file.slice(0, 6))}
			</button>
			{manage && <Unlink disabled={actions.saving} onRemove={() => void actions.save(pageEdit("detach-page", rowId, link, page))} />}
		</span>)}
	</div>;
}

export function PageLessons({ source, outline, index, actions, back }: {
	source: Source; outline: LearningOutline; index: LearningIndex; actions: LessonActions; back(): void;
}) {
	const visible = useSyncExternalStore(source.subscribe, source.getSnapshot);
	const page = textbookPage(visible);
	const [choosing, setChoosing] = useState(false);
	const [query, setQuery] = useState("");
	const [limit, setLimit] = useState(40);
	const entries = useMemo(() => outline.rows.flatMap(row => row.links.map(link => {
		const passage = resolvePassage(index, link.target);
		const label = lessonLabel(row, link);
		const title = row.title + (label !== row.title ? " · " + label : "");
		const snippet = passage?.text.slice(0, 300).replace(/^\s*#{1,6}\s+[^\n]*\n+/, "").trim().slice(0, 120);
		return { id: row.id, link, title, chapter: row.chapter, passage, snippet, pages: textbookPages(link, passage?.text) };
	})), [outline, index]);
	if (!page) return <div className="space-y-2 px-3">请重新打开教材，再点「本页讲解」。<button type="button" className={small} onClick={back}>返回目录</button></div>;
	const linked = (item: typeof entries[number]) => item.pages.some(p => sameTextbookPage(p, page));
	const matches = entries.filter(linked);
	const candidates = choosing ? entries.filter(item => item.passage && !linked(item) &&
		(item.title.includes(query.trim()) || item.chapter.includes(query.trim()) || item.passage.text.includes(query.trim()))) : [];
	const add = async (item: typeof entries[number]) => {
		if (source.getSnapshot() !== visible) return;
		if (await actions.save(pageEdit("attach-page", item.id, item.link, page))) {
			setQuery(""); setChoosing(false);
		}
	};
	return <div data-testid="page-lessons" className="space-y-2 px-2 pb-2">
		<div className="rounded-lg bg-muted p-2">
			<div className="truncate text-xs text-muted-foreground" title={page.name}>{page.name}</div>
			<strong>PDF 第 {page.page} 页{visible?.printed && " · 书页 " + visible.printed}</strong>
		</div>
		{matches.map(item => <div key={page.file + ":" + page.page + ":" + item.link.id} data-testid="linked-lesson" className="flex items-start border-b pb-2">
			<button type="button" className="min-w-0 flex-1 rounded p-1 text-left hover:bg-accent disabled:text-muted-foreground"
				disabled={!item.passage} onClick={() => actions.go(item.link.target)}>
				<span className="block text-xs text-muted-foreground">{item.chapter}{item.link.pages === undefined && " · 原文引用"}</span>
				{item.title}
				<span className="line-clamp-2 text-xs text-muted-foreground">{item.snippet ?? "讲解已更改，请在目录中修复"}</span>
			</button>
			{!actions.damaged && <Unlink disabled={actions.saving} onRemove={() => void actions.save(pageEdit("detach-page", item.id, item.link, page))} />}
		</div>)}
		{!matches.length && <p className="py-1 text-xs text-muted-foreground">这一页还没有关联讲解。</p>}
		{!actions.damaged && <button type="button" disabled={actions.saving} className="w-full rounded border py-1.5 text-xs hover:bg-accent"
			onClick={() => setChoosing(!choosing)}>{choosing ? "取消关联" : "关联已有讲解"}</button>}
		{choosing && <>
			<input type="search" value={query} aria-label="筛选讲解" placeholder="搜索章节、标题或讲解原文"
				className="w-full rounded border bg-background p-2 text-xs" onChange={e => { setQuery(e.target.value); setLimit(40); }} />
			{!candidates.length && <div className="text-xs text-muted-foreground">没有可关联的讲解。旧会话可先在目录里补建。</div>}
			{candidates.slice(0, limit).map(item => <button key={item.link.id} type="button" disabled={actions.saving}
				className="block w-full rounded p-1.5 text-left hover:bg-accent" onClick={() => void add(item)}>
				<span className="block text-xs text-muted-foreground">{item.chapter} · 关联到 PDF {page.page}</span>
				{item.title}<span className="line-clamp-2 text-xs text-muted-foreground">{item.snippet}</span>
			</button>)}
			{candidates.length > limit && <button type="button" className={small} onClick={() => setLimit(limit + 40)}>更多讲解</button>}
		</>}
	</div>;
}
