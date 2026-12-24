"use client";

import { createContext, useCallback, useContext, useImperativeHandle, type ReactNode, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Pin, PinOff, BookOpenText, Undo2, WaypointsIcon, X } from "lucide-react";
import { accumulateOutline, indexLearning, lessonLabel, lessonKinds, type LessonKind, messageAnchorId, planBindings, resolvePassage, validOutline,
	type PluginSurfaceTarget, type LearningOutline, type OutlineEdit, type OutlineRow, type LhMessage, type Passage } from "@/src/core";
import { scrollSessionTarget, type SessionScrollContext } from "./session-navigation";

import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { cn } from "@/lib/utils";
import { Hint } from "./ui/hint";
import { latestTree, PlanPopup, SessionPlanPopup, type PopupMessage } from "./plan-block";

import { useSessionPlanOpening } from "./session-plan-opening";
import { directoryPinned, rememberPin } from "./outline-folds";
import { EntryContext, useLessonWorkspace } from "./lesson-workspace";
export { PassageAction } from "./lesson-workspace";
import { capture } from "./reading-position";
import { OutlineTree, kindNames } from "./outline-tree";
import { PageLessons, useTextbookNavigation, type TextbookSurface } from "./textbook-navigation";
import { LearningEvidencePanel } from "./learning-evidence-panel";
import type { ReadingPosition as Stop } from "../electron/reading-position-codec.cjs";
const chip = "lh-no-drag inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs hover:bg-accent";
const action = "rounded px-2 py-1 text-xs hover:bg-accent disabled:cursor-default disabled:opacity-50";

function useLearningNavigation(chatId: string, messages: readonly LhMessage[] | undefined, initial: LearningOutline | undefined,
	scroll: RefObject<SessionScrollContext | null>, closePlan: () => void, surface: TextbookSurface) {
	const index = useMemo(() => indexLearning(messages ?? []), [messages]);
	const [saved, setSaved] = useState(initial);
	const outline = useMemo(() => accumulateOutline(saved, index), [saved, index]);
	const [open, changeOpen] = useState(false);
	const [pinned, setPinned] = useState(false);
	const [spot, setSpot] = useState({ serial: 0, edit: "" });
	const sidebar = useRef<HTMLElement>(null);
	useEffect(() => {
		if (messages && directoryPinned(document, chatId)) { setPinned(true); changeOpen(true); }
	}, [chatId, !!messages]);
	function pin(value: boolean) {
		setPinned(value);
		rememberPin(document, chatId, value);
	}
	const keepOpen = () => pinned && sidebar.current && getComputedStyle(sidebar.current).position !== "absolute";
	const [stack, setStack] = useState<Stop[]>([]);
	const [notice, setNotice] = useState("");
	const changeForReader = useCallback((value: boolean) => {
		if (value || !pinned || !sidebar.current || getComputedStyle(sidebar.current).position === "absolute") changeOpen(value);
	}, [pinned]);
	const textbook = useTextbookNavigation(chatId, surface, changeForReader, setNotice);
	function setOpen(value: boolean) {
		textbook.clear();
		if (!value && pinned) pin(false);
		changeOpen(value);
	}
	const cancel = useRef<() => void>(() => {});
	useEffect(() => () => cancel.current(), [chatId]);
	const [archive, selectArchive] = useState<string>();
	const plan = index.plans.find(p => p.id === archive) ?? index.activePlan;
	const [saving, setSaving] = useState(false);
	const [canUndo, setUndo] = useState(false);
	const [focus, setFocus] = useState<string>();
	const needsSave = saved?.structure !== 1 && outline.rows.length > 0;
	async function save(edit: OutlineEdit) {
		if (saving) return false;
		setSaving(true);
		try {
			const response = await fetch("/api/chats/" + encodeURIComponent(chatId) + "/outline", {
				method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision: outline.revision, edit }),
			});
			const result = await response.json();
			if (!response.ok || !validOutline(result)) {
				setNotice(result.error ?? "目录未保存，请重试。");
				return false;
			}
			setSaved(result);
			setUndo(["link", "place", "chapter", "move", "arrange", "merge", "save", "chronological"].includes(edit.type));
			setNotice("");
			return true;
		} catch { setNotice("目录未保存，请检查连接后重试。"); return false; }
		finally { setSaving(false); }
	}
	const firstParts = useMemo(() => {
		const parts = new Map<string, string>();
		for (const p of index.passages.values()) if (!parts.has(p.messageId)) parts.set(p.messageId, p.partId);
		return parts;
	}, [index]);
	const {targets, choices} = useMemo(() => planBindings(index, outline, plan), [index, outline, plan]);
	const current = outline.rows.flatMap(row => row.links).find(link => link.id === index.current);
	const currentTarget = resolvePassage(index, current?.target);

	function arrive(destination: Stop, mode: "jump" | "back" | "current") {
		cancel.current();
		setNotice("");
		const main = scroll.current?.scrollRef.current;
		const from = main && mode === "jump" ? capture(main) : undefined;
		closePlan();
		if (!keepOpen()) changeOpen(false);
		textbook.clear();
		const start = performance.now();
		let active: HTMLElement | undefined;
		let retry = 0, clear = 0, firstArrival = 0;
		const abort = new AbortController();
		const stop = () => {
			abort.abort();
			window.clearTimeout(retry);
			window.clearTimeout(clear);
			active?.classList.remove("lh-source-highlight");
		};
		cancel.current = stop;
		const locate = () => {
			const container = scroll.current?.scrollRef.current;
			const target = container?.querySelector<HTMLElement>('[data-reading-key="' + CSS.escape(destination.key) + '"]');
			if (!container || !target || !container.clientHeight) {
				if (performance.now() - start < 10000) retry = window.setTimeout(locate, 80);
				else setNotice("原消息暂不可见，请重试或在目录中修复关联。");
				return;
			}
			if (!firstArrival) {
				firstArrival = performance.now();
				if (mode === "jump" && from) setStack(prev => [...prev, from]);
				if (mode === "back") setStack(prev => prev.slice(0, -1));
				if (mode === "current") setStack([]);
				for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
					container.addEventListener(event, stop, { signal: abort.signal, passive: true });
				}
				clear = window.setTimeout(stop, 2000);
			}
			if (target !== active) {
				active?.classList.remove("lh-source-highlight");
				active = target;
				scrollSessionTarget(target, container, scroll.current);
				target.classList.add("lh-source-highlight");
			}
			// content-visibility:auto lays out older rows after the first scroll.
			const delta = target.getBoundingClientRect().top - container.getBoundingClientRect().top - destination.offset;
			if (Math.abs(delta) > 1) container.scrollTop += delta;
			if (performance.now() - firstArrival < 700) retry = window.setTimeout(locate, 70);
		};
		retry = window.setTimeout(locate, 0);
	}
	function go(passage: Passage) {
		if (resolvePassage(index, passage)) arrive({ key: passage.partId, offset: 16 }, "jump");
		else setNotice("原消息已更改或缺失，请修复关联。");
	}
	function nodeLink(nodeId: string) {
		const passage = targets.get(nodeId);
		if (passage) return { href: "#" + encodeURIComponent(messageAnchorId(firstParts.get(passage.messageId) === passage.partId ? passage.messageId : "plan:" + passage.partId)), label: "跳至原讲解" };
	}
	function follow(href: string) {
		for (const [id, target] of targets) if (nodeLink(id)?.href === href) { go(target); return; }
	}
	const back = stack.at(-1);
	const controls = <>
		<button type="button" className={action} disabled={!back} onClick={() => back && arrive(back, "back")}>返回跳转前位置</button>
		<button type="button" className={action} disabled={!currentTarget} onClick={() => currentTarget && arrive({ key: currentTarget.partId, offset: 16 }, "current")}>返回当前学习位置</button>
	</>;
	const toolbar = <>
		<button type="button" className={chip} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="outline-chip">
			<BookOpenText className="size-3.5 text-primary" />目录
		</button>
		{!open && back && <button type="button" title="返回跳转前位置" aria-label="返回跳转前位置" className={chip} onClick={() => arrive(back, "back")}><Undo2 className="size-3.5" /></button>}
		{!open && back && currentTarget && <button type="button" className={chip} aria-label="返回当前学习位置" onClick={() => arrive({ key: currentTarget.partId, offset: 16 }, "current")}>回到当前</button>}
		{!open && notice && <span role="status" className="absolute top-full right-2 z-20 rounded border bg-background p-2 text-xs">{notice}</span>}
	</>;
	function locateLink(id: string, edit: boolean) {
		setFocus(id);
		setSpot(prev => ({ serial: prev.serial + 1, edit: edit ? id : "" }));
		setOpen(true);
	}
	return { chatId, open, setOpen, pin, pinned, sidebar, spot, locateLink, toolbar, canUndo, focus, setFocus, needsSave, targets, choices, controls, plan, nodeLink, follow, index, outline, save, saving, go, notice, selectArchive, textbook,
		messages, showAnswer: (key: string) => arrive({ key, offset: 16 }, "jump"),
		damaged: saved !== undefined && !validOutline(saved) };
}

export type DirectoryNavigation = ReturnType<typeof useLearningNavigation>;

export interface NavigationHandle {
	planOpen: boolean;
	openPlan(markerId?: string): void;
	closePlan(): void;
}

interface NavigationState {
	navigation: ReturnType<typeof useLearningNavigation>;
	messages: readonly PopupMessage[];
	teaching: boolean;
	hasPlan: boolean;
	planOpen: boolean;
	setPlanOpen(value: boolean): void;
	pageTarget?: PluginSurfaceTarget;
	window: ReturnType<typeof useSessionPlanOpening>;
	workspace: ReturnType<typeof useLessonWorkspace>;
}
const NavigationContext = createContext<NavigationState | null>(null);

// Own interaction state below Chat. Only these three consumers redraw on a
// toggle. The transcript, questions and plugin hosts retain their elements.
export function NavigationProvider({ chatId, control, messages, canonical, initial, scroll, children, readerPanel, openTextbook, pageTarget, sourceReady = true }: TextbookSurface & {
	pageTarget?: PluginSurfaceTarget;
	sourceReady?: boolean;
	chatId: string;
	control: RefObject<NavigationHandle | null>;
	messages: readonly PopupMessage[];
	canonical?: readonly LhMessage[];
	initial?: LearningOutline;
	scroll: RefObject<SessionScrollContext | null>;
	children: ReactNode;
}) {
	const hasPlan = useMemo(() => !!latestTree(messages), [messages]);
	const window = useSessionPlanOpening(pageTarget, hasPlan, sourceReady);
	const planOpen = window.isOpen;
	const closePlan = () => { if (!window.docked.current) window.close(); };
	const setPlanOpen = (value: boolean) => value ? window.open() : window.close();
	const navigation = useLearningNavigation(chatId, canonical, initial, scroll, closePlan, canonical ? { readerPanel, openTextbook } : {});
	const workspace = useLessonWorkspace(navigation, pageTarget, openTextbook);
	useImperativeHandle(control, () => ({
		get planOpen() { return planOpen && !window.docked.current; }, closePlan,
		openPlan(markerId) {
			navigation.selectArchive(markerId ? navigation.index.markers.get(markerId) : undefined);
			setPlanOpen(true);
		},
	}));
	return <NavigationContext.Provider value={{ navigation, messages, teaching: !!canonical, hasPlan, planOpen, setPlanOpen, window, pageTarget, workspace }}>
		<EntryContext.Provider value={workspace.entryContext}>{children}{workspace.panels}</EntryContext.Provider>
	</NavigationContext.Provider>;
}

export function NavigationToolbar() {
	const { navigation, teaching, hasPlan, planOpen, setPlanOpen, window } = useContext(NavigationContext)!;
	return <>
		{teaching && navigation.toolbar}
		{hasPlan && (
			<Hint label={planOpen ? "关闭计划" : "打开完整计划"} side="bottom">
				<button
					type="button"
					data-testid="plan-chip"
					aria-expanded={planOpen}
					onClick={(e) => {
						blurAfterPointerClick(e);
						navigation.selectArchive(undefined);
						setPlanOpen(!planOpen || window.docked.current);
					}}
					className={cn(
						"lh-no-drag flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium uppercase tracking-wide transition-colors",
						planOpen
							? "border-border bg-accent text-foreground"
							: "border-border/80 text-muted-foreground hover:border-border hover:text-foreground",
					)}
				>
					<WaypointsIcon className="size-3.5 text-primary" aria-hidden />
					计划
				</button>
			</Hint>
		)}
	</>;
}

export function DirectoryPanel() {
	const { navigation } = useContext(NavigationContext)!;
	return navigation.open ? <LearningDirectory key={navigation.textbook.source ? "page" : "outline" + navigation.spot.serial} navigation={navigation} /> : null;
}

export function PlanPanel() {
	const { navigation, planOpen, messages, window, pageTarget } = useContext(NavigationContext)!;
	if (!planOpen) return null;
	const props: React.ComponentProps<typeof PlanPopup> = {
		plans: navigation.index.plans,
		choices: navigation.choices,
		onChoose: (link, directory) => {
			if (!directory) { navigation.go(link.target); return; }
			if (!window.docked.current) window.close();
			navigation.locateLink(link.id, false);
		},
		focusNode: navigation.outline.rows.flatMap(r => r.links).find(l => l.id === navigation.focus && l.planId === navigation.plan?.id)?.nodeId,
		onSelectPlan: navigation.selectArchive, messages, onClose: window.close,
		activePlan: navigation.plan, nodeLink: navigation.nodeLink, onFollowNode: navigation.follow,
	};
	return pageTarget ? <SessionPlanPopup {...props} pageTarget={pageTarget} restored={window.isRestored} onDockChange={window.onDockChange} />
		: <PlanPopup key={navigation.plan?.id} {...props} />;
}

function LearningDirectory({ navigation: nav }: { navigation: DirectoryNavigation }) {
	const { setPlanOpen, workspace } = useContext(NavigationContext)!;
	const [editorLink, setEditorLink] = useState<string>();
	const [editing, setEditing] = useState<OutlineRow | "new">();
	const [manage, setManage] = useState(!!nav.spot.edit);
	const [evidence, setEvidence] = useState(false);
	if (evidence && nav.messages) return <LearningEvidencePanel messages={nav.messages} nav={nav} back={() => setEvidence(false)} />;
	return <aside ref={nav.sidebar} aria-label="学习目录" data-fixed={nav.pinned || undefined} className="lh-outline-panel absolute inset-y-0 left-0 z-20 flex w-[22rem] max-w-full shrink-0 flex-col border-r bg-background shadow-lg"
		onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); nav.setOpen(false); } }}>
		<header className="flex flex-wrap items-center gap-1 px-2 py-2">
			<h2 className="text-sm font-semibold">{nav.textbook.source ? "本页讲解" : "学习目录"}</h2>
			{nav.textbook.source && <button type="button" className={action + " ml-auto"} onClick={nav.textbook.clear}>返回目录</button>}
			{!nav.textbook.source && !editing && !manage && <button type="button" className={action + " text-primary"} data-testid="evidence-chip"
				onClick={() => setEvidence(true)}>证据</button>}
			{!nav.textbook.source && !nav.damaged && !editing && <div className="ml-auto">
				<button type="button" className={action} onClick={() => setEditing("new")}>补建</button>
				<button type="button" className={action} onClick={() => setManage(!manage)}>{manage ? "完成" : "编辑"}</button>
			</div>}
			<button type="button" className={action} aria-pressed={nav.pinned} title={nav.pinned ? "取消固定目录" : "固定目录"} aria-label="固定目录" onClick={() => nav.pin(!nav.pinned)}>
				{nav.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
			</button>
			<button type="button" className={action} aria-label="关闭目录" onClick={() => nav.setOpen(false)}><X className="size-4" /></button>
		</header>
		{workspace.current && !editing && !manage && !nav.textbook.source && <button type="button" data-testid="section-pin" className="mx-2 mb-2 flex items-center gap-2 rounded-lg bg-primary/5 px-3 py-2 text-left text-xs text-primary hover:bg-primary/10" onClick={() => workspace.openSection()}>
			<BookOpenText className="size-4 shrink-0" /><span className="truncate">小节计划 · {workspace.current.title}</span>
		</button>}
		<div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 text-sm">
			{nav.damaged && <p role="alert">目录数据异常，仅显示可核实的记录。</p>}
			{nav.textbook.source ? <PageLessons source={nav.textbook.source} outline={nav.outline} index={nav.index} actions={nav} back={nav.textbook.clear} />
				: editing ? <OutlineEditor nav={nav} row={editing === "new" ? undefined : editing} initialLink={editorLink}
					close={() => { setEditing(undefined); setEditorLink(undefined); }} />
				: <OutlineTree nav={nav} manage={manage} edit={(row, id) => { setEditorLink(id); setEditing(row); }}
					showPlan={link => { nav.selectArchive(link.planId); nav.setFocus(link.id); if (!nav.pinned) nav.setOpen(false); setPlanOpen(true); }} />}
		</div>
		{nav.notice && <p role="status" className="p-2 text-xs">{nav.notice}</p>}
		<footer className="flex flex-wrap justify-between border-t p-2">{nav.controls}</footer>
	</aside>;
}


function OutlineEditor({ nav, row, initialLink, close }: { initialLink?: string; nav: ReturnType<typeof useLearningNavigation>; row?: OutlineRow; close: () => void }) {
	const [title, setTitle] = useState(row?.title ?? "");
	const [chapter, setChapter] = useState(row?.chapter ?? "");
	const [linkId, setLinkId] = useState(initialLink ?? row?.links[0]?.id);
	const [kind, setKind] = useState<LessonKind>("lesson");
	const [selected, select] = useState<Passage>();
	const [query, search] = useState("");
	const [merge, setMerge] = useState("");
	const [node, setNode] = useState("");
	const linked = row?.links.find(link => link.id === linkId);
	const selectedText = resolvePassage(nav.index, selected ?? linked?.target)?.text;
	const results = useMemo(() => Array.from(nav.index.passages.values()).filter(p => p.text.includes(query.trim())).reverse(), [nav.index, query]);
	const [limit, setLimit] = useState(50);
	const field = "mt-1 block w-full rounded border bg-background p-2 text-sm";
	const nodes = nav.index.plans.flatMap((plan, i) => plan.tree.nodes.map(n => ({ planId: plan.id, nodeId: n.id, label: (i + 1) + " · " + n.title })));
	async function submit() {
		const binding = nodes.find(n => JSON.stringify([n.planId, n.nodeId]) === node);
		const ok = await nav.save(merge && row ? { type: "merge", id: row.id, into: merge } : {
			type: "save", id: row?.id, chapter, title, linkId, partId: selected?.partId, signature: selected?.signature,
			planId: binding?.planId, nodeId: binding?.nodeId, detachNode: node === "detach" || undefined, kind,
		});
		if (ok) close();
	}
	return <div className="space-y-3 px-2 text-xs">
		{row && row.links.every(l => l.kind !== "chapter-plan") && <label className="block">合并到
			<select className={field} value={merge} onChange={e => setMerge(e.target.value)}>
				<option value="">不合并</option>
				{nav.outline.rows.filter(r => r.id !== row.id && r.links.every(l => l.kind !== "chapter-plan")).map(r => <option key={r.id} value={r.id}>{r.chapter} · {r.title}</option>)}
			</select>
		</label>}
		{merge ? <p>将本节并入所选小节，保留全部讲解入口。</p> : <>
			<label className="block">所属章节<input className={field} list="outline-chapters" value={chapter} maxLength={160} onChange={e => setChapter(e.target.value)} /></label>
			<datalist id="outline-chapters">{Array.from(new Set(nav.outline.rows.map(r => r.chapter)), name => <option key={name}>{name}</option>)}</datalist>
			<label className="block">小节标题<input className={field} value={title} maxLength={300} onChange={e => setTitle(e.target.value)} /></label>
			{!row && <label className="block">入口类型<select value={kind} className={field} onChange={e => setKind(e.target.value as LessonKind)}>{lessonKinds.map(k => <option key={k} value={k}>{kindNames[k]}</option>)}</select></label>}
			{!!nodes.length && <label className="block">关联计划节点（可选）
				<select aria-label="关联计划节点" className={field} value={node} onChange={e => setNode(e.target.value)}>
					<option value="">{row ? "保留原关联" : "仅补建目录"}</option>
					{linked?.nodeId && <option value="detach">解除与计划节点的关联</option>}
					{nodes.map(n => <option key={JSON.stringify([n.planId, n.nodeId])} value={JSON.stringify([n.planId, n.nodeId])}>{n.label}</option>)}
				</select>
			</label>}
			{row && row.links.length > 1 && <select aria-label="修改讲解入口" value={linkId} onChange={e => { setLinkId(e.target.value); select(undefined); setNode(""); }} className={field}>
				{row.links.map(link => <option key={link.id} value={link.id}>{lessonLabel(row, link)}</option>)}
			</select>}
			<p className="line-clamp-3 break-words text-muted-foreground">{selectedText ? "关联讲解 · " + selectedText.slice(0, 120) : "请选择原始讲解"}</p>
			<label className="block">定位原文<input className={field} value={query} placeholder="输入原文片段筛选" onChange={e => search(e.target.value)} /></label>
			<div className="max-h-44 overflow-auto rounded border">
				{results.slice(0, limit).map(p => <button key={p.partId} type="button" title={p.text.slice(0, 500)} aria-pressed={p.partId === selected?.partId}
					className="block w-full border-b p-2 text-left hover:bg-accent aria-pressed:bg-accent" onClick={() => select(p)}>
					<span className="line-clamp-2 break-words">{p.text.slice(0, 130)}</span>
					<span className="text-muted-foreground">{p.partId}</span>
				</button>)}
				{results.length > limit && <button type="button" className={action} onClick={() => setLimit(limit + 50)}>更早的讲解</button>}
				{!results.length && <p className="p-2">没有匹配的讲解</p>}
			</div>
		</>}
		<div className="flex justify-end gap-2">
			<button type="button" className={action} disabled={nav.saving} onClick={close}>取消</button>
			<button type="button" className="rounded bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50"
				disabled={nav.saving || (!merge && (!chapter.trim() || !title.trim() || (!row && !selected)))} onClick={submit}>{merge ? "确认合并" : "保存"}</button>
		</div>
	</div>;
}
