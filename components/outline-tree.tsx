"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { CalendarDays, ChevronRight, Ellipsis, GripVertical, LocateFixed } from "lucide-react";
import { chapterKey, chapterScope, lessonKinds, lessonLabel, resolvePassage, sectionPlan, sectionVersions, textbookName,
	type LessonKind, type LessonLink, type OutlineRow } from "@/src/core";
import type { DirectoryNavigation } from "./learning-directory";
import { TextbookChips } from "./textbook-navigation";
import { initialFolds, saveFolds } from "./outline-folds";
import { cn } from "@/lib/utils";

export const kindNames: Record<LessonKind, string> = {
	"chapter-plan": "章节计划", "section-plan": "小节计划", lesson: "正式讲解",
	supplement: "补充讲解", assessment: "小节测评", review: "小节回顾",
};
const small = "text-xs px-1.5 py-1 rounded hover:bg-accent disabled:opacity-40";
const field = "w-full border bg-background rounded-md px-2 py-1.5 text-xs";
type Props = {
	nav: DirectoryNavigation; manage: boolean;
	edit(row: OutlineRow, id?: string): void;
	showPlan(link: LessonLink): void;
};
type Drag = { kind: "chapter" | "row" | "lesson"; id: string };

function Rename({ title, cancel, save }: { title: string; cancel(): void; save(title: string): Promise<boolean> }) {
	const [value, setValue] = useState(title);
	return <input autoFocus aria-label="就地重命名" className={field} value={value} maxLength={300}
		onChange={e => setValue(e.target.value)} onFocus={e => e.target.select()}
		onBlur={cancel} onKeyDown={e => {
			e.stopPropagation();
			if (e.nativeEvent.isComposing) return;
			if (e.key === "Escape") cancel();
			if (e.key === "Enter" && value.trim()) {
				e.preventDefault();
				void save(value.trim()).then(ok => { if (ok) cancel(); });
			}
		}}/>;
}

function SectionMenu({ nav, row, edit, showPlan, close }: Omit<Props,"manage"> & {row: OutlineRow; close(): void}) {
	const versions = sectionVersions(row);
	const head = sectionPlan(row);
	const linked = head?.planId ? head : row.links.find(l => l.planId);
	return <div className="ml-4 rounded-lg border bg-muted/30 p-2 text-xs" role="group" aria-label="小节计划历史">
		{versions.map((v,i) => <div key={v.id} className="flex items-center justify-between">
			<button className={small+" text-left"} disabled={!resolvePassage(nav.index,v.target)} onClick={() => nav.go(v.target)}>
				{i === 0 ? "初始计划" : "修订 "+i} · {v.title}
			</button>
			{v === head ? <span className="shrink-0 text-primary">默认</span> :
				<button className={small+" shrink-0"} disabled={nav.damaged || nav.saving || !resolvePassage(nav.index,v.target)}
					onClick={async () => {
						if (await nav.save({type:"link", id:row.id, linkId:v.id, kind:"section-plan",
							title:v.title ?? "小节计划", preferred:true})) close();
					}}>设为默认</button>}
		</div>)}
		{!versions.length && (head?.overview ? <button className={small} onClick={() => nav.go(head.target)}>本节路线与首讲</button>
			: <p className="text-muted-foreground">未找到独立计划，可补建并移入本节。</p>)}
		{linked && nav.index.plans.some(p=>p.id === linked.planId) && <button className={small} onClick={() => showPlan(linked)}>在计划中显示</button>}
		<button className={small} disabled={nav.damaged} onClick={() => edit(row)}>编辑小节</button>
		<button className={small} onClick={close}>收起</button>
	</div>;
}

function LinkEditor({ nav, row, link, close, edit, showPlan }: Omit<Props,"manage"> & {
	row: OutlineRow; link: LessonLink; close(): void;
}) {
	const [title, setTitle] = useState(link.title || row.title);
	const [kind, setKind] = useState(link.kind ?? "lesson");
	const [into, setInto] = useState(row.id);
	const pos = row.links.indexOf(link);
	const change = async (hidden = link.hidden, preferred = false) => {
		if (await nav.save({ type: "link", id: row.id, linkId: link.id, title, kind, hidden, preferred })) close();
	};
	const move = async (before?: string, split?: string) => {
		if (await nav.save({ type: "arrange", links: [link.id], into, before, split })) close();
	};
	return <fieldset disabled={nav.saving} className="my-1 space-y-1.5 rounded-lg border bg-muted/40 p-2 text-xs"
		onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
		<input aria-label="讲解标题" className={field} maxLength={300} value={title} onChange={e => setTitle(e.target.value)}
			onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing && title.trim()) void change(); }} />
		<select aria-label="入口类型" className={field} value={kind} onChange={e => setKind(e.target.value as LessonKind)}>
			{lessonKinds.map(k => <option key={k} value={k}>{kindNames[k]}</option>)}
		</select>
		<div className="flex flex-wrap">
			<button className={small + " font-semibold text-primary"} disabled={!title.trim()} onClick={() => void change()}>保存标题和类型</button>
			{kind === "section-plan" && <button className={small} onClick={() => void change(false,true)}>设为默认计划</button>}
			<button className={small} onClick={close}>取消</button>
		</div>
		{link.kind !== "chapter-plan" && <>
			<div className="flex gap-1 border-t pt-1">
				<button className={small} disabled={!pos || into !== row.id} onClick={() => void move(row.links[pos-1]?.id)}>上移</button>
				<button className={small} disabled={pos === row.links.length-1 || into !== row.id} onClick={() => void move(row.links[pos+2]?.id)}>下移</button>
				<button className={small} disabled={row.links.length < 2 || into !== row.id || !title.trim()} onClick={() => void move(undefined, title)}>拆为小节</button>
			</div>
			<div className="flex gap-1">
				<select aria-label="移动讲解到" className={field + " min-w-0"} value={into} onChange={e => setInto(e.target.value)}>
					{nav.outline.rows.filter(r => r.links.some(l => l.kind !== "chapter-plan")).map(r =>
						<option key={r.id} value={r.id}>{r === row ? "选择目标小节" : r.chapter + " · " + r.title}</option>)}
				</select>
				<button className={small+" shrink-0"} disabled={into === row.id} onClick={() => void move()}>移入</button>
			</div>
		</>}
		<div className="flex flex-wrap">
			{link.planId && nav.index.plans.some(p => p.id === link.planId) && <button className={small} onClick={() => showPlan(link)}>在计划中显示</button>}
			<button className={small} onClick={() => edit(row, link.id)}>修复原文</button>
			<button className={small} onClick={() => void change(!link.hidden)}>{link.hidden ? "恢复显示" : "隐藏入口"}</button>
		</div>
	</fieldset>;
}

function Disclosure({ label, folded, toggle }: { label: string; folded: boolean; toggle(): void }) {
	return <button aria-label={(folded ? "展开" : "折叠") + label} aria-expanded={!folded}
		className="shrink-0 rounded p-1 hover:bg-accent" onClick={toggle}>
		<ChevronRight className={cn("size-4", !folded && "rotate-90")} />
	</button>;
}
export function OutlineTree({ nav, manage, edit, showPlan }: Props) {
	const [folded, setFolded] = useState(() => initialFolds(document,nav.chatId,nav.outline.rows,nav.index.current));
	const [menu, setMenu] = useState(nav.spot?.edit ?? "");
	const [sectionMenu, setSectionMenu] = useState("");
	const [rename, setRename] = useState("");
	const [selected, setSelected] = useState<string[]>([]);
	const [upcoming, setUpcoming] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const drag = useRef<Drag | null>(null);
	const chapters = new Map<string, OutlineRow[]>();
	const focus = nav.focus;
	const current = nav.index.current;
	for (const row of nav.outline.rows) {
		const id = chapterScope(row);
		if (!chapters.has(id)) chapters.set(id, []);
		chapters.get(id)!.push(row);
	}
	const locked = nav.saving || nav.damaged;
	const updateFolds = (next: Set<string>) => {
		setFolded(next);
		saveFolds(document,nav.chatId,next,current);
	};
	const toggle = (id: string) => {
		const next = new Set(folded);
		if (next.has(id)) next.delete(id); else next.add(id);
		updateFolds(next);
	};
	const locate = (id: string) => {
		const target = root.current?.querySelector<HTMLElement>('[data-link-id="' + CSS.escape(id) + '"]');
		if (target) {
			target.scrollIntoView({ block: "center" });
			target.focus({ preventScroll: true });
		}
	};
	useEffect(() => {
		if (!focus) return;
		locate(focus);
	}, [focus]);
	const undo = () => {
		if (nav.canUndo && !locked) { setMenu(""); setSelected([]); void nav.save({ type: "undo" }); }
	};
	const place = async (target: OutlineRow, before?: string, chapter = false, after = false) => {
		const d = drag.current;
		drag.current = null;
		if (!d || locked) return;
		if (d.kind === "lesson") {
			const links = selected.includes(d.id) ? selected : [d.id];
			if (chapter || target.links.every(l => l.kind === "chapter-plan") || (before && links.includes(before))) return;
			if (before && after) {
				const pos = target.links.findIndex(l => l.id === before);
				before = target.links.slice(pos+1).find(l => !links.includes(l.id))?.id;
			}
			if (await nav.save({ type: "arrange", links, into: target.id, before })) setSelected([]);
		} else if (d.id !== target.id && (d.kind === "row" || chapter)) {
			await nav.save({ type: d.kind === "chapter" ? "chapter" : "place", id: d.id, into: target.id, after });
		}
	};
	const dragging = (kind: Drag["kind"], id: string) => ({
		draggable: manage && !locked,
		onDragStart: (e: DragEvent) => {
			e.stopPropagation();
			drag.current = { kind, id };
			e.dataTransfer.effectAllowed = "move";
			e.dataTransfer.setData("application/x-lh-outline", kind);
		},
		onDragEnd: () => { drag.current = null; },
	});
	const drop = (row: OutlineRow, before?: string, chapter = false) => ({
		onDragOver: (e: DragEvent) => { if (manage && drag.current) { e.preventDefault(); e.currentTarget.classList.add("bg-accent"); } },
		onDragLeave: (e: DragEvent) => e.currentTarget.classList.remove("bg-accent"),
		onDrop: (e: DragEvent) => {
			e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.remove("bg-accent");
			const box = e.currentTarget.getBoundingClientRect();
			if (manage && drag.current) void place(row, before, chapter, e.clientY > box.top + box.height * 0.55);
		},
	});
	const reorder = async (row: OutlineRow) => {
		if (await nav.save({ type: "arrange", into: row.id, links: selected })) setSelected([]);
	};
	return <div ref={root} tabIndex={-1} className="outline-none" onKeyDown={e => {
		if (e.ctrlKey && e.key === "z" && nav.canUndo && !(e.target instanceof HTMLInputElement)) {
			e.preventDefault(); e.stopPropagation(); undo();
		}
	}}>
		<div className="mb-2 flex flex-wrap items-center border-b pb-1 text-muted-foreground">
			<button className={small} onClick={() => { nav.setFocus(undefined); updateFolds(new Set()); }}>全部展开</button>
			<button className={small} onClick={() => { nav.setFocus(undefined); updateFolds(new Set([...chapters.keys()].map(c => "c:"+c))); }}>全部折叠</button>
			{nav.canUndo && <button className={small} disabled={locked} onClick={undo}>撤销</button>}
			{!manage && nav.index.activePlan && <button className={small} aria-pressed={upcoming} onClick={() => setUpcoming(!upcoming)}>{upcoming ? "隐藏未学" : "显示未学"}</button>}
			{current && <button className={small + " ml-auto"} aria-label="定位当前目录项" title="定位当前目录项" onClick={() => {
				nav.setFocus(current); requestAnimationFrame(() => locate(current));
			}}><LocateFixed className="size-4" /></button>}
		</div>
		{nav.needsSave && !nav.damaged && <div className="mb-2 rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
			已按原记录整理旧目录。<button className={small + " text-primary"} disabled={locked} onClick={() => void nav.save({ type: "persist" })}>保存整理结果</button>
		</div>}
		{manage && <p className="mb-1 px-2 text-xs text-muted-foreground">{selected.length ? "已选 " + selected.length + " 条，可拖动或选择移入本节。" : "双击标题改名，回车保存。拖动排序，点 ··· 移动或恢复隐藏项。"}</p>}
		{!chapters.size && <p className="p-2 text-muted-foreground">尚未找到能准确关联的讲解。旧会话可手动补建。</p>}
		{Array.from(chapters, ([scope, rows]) => {
			const first = rows[0]!;
			const chapter = first.chapter;
			const siblings = rows.filter(r => r.links.some(l => l.kind !== "chapter-plan"));
			const source = textbookName(first);
			const peers = [...chapters.values()].filter(c => chapterKey(c[0]!.chapter) === chapterKey(chapter));
			const links = rows.flatMap(r => r.links);
			const active = links.some(l => l.id === focus);
			const closed = !active && (folded.has("c:"+scope) || folded.has("c:"+chapter));
			const plans = (nav.outline.chapters ?? []).filter(c => chapterKey(c.chapter) === chapterKey(chapter) &&
				(c.series ? c.series === first.series : peers.length === 1) && !links.some(l => l.hidden && l.target.partId === c.target.partId));
			const chapterLink = links.find(l => l.kind === "chapter-plan" && !l.hidden);
			const chapterTarget = chapterLink?.target ?? (plans.find(c => /正式教学计划/.test(c.title)) ?? plans[0])?.target;
			const toggleChapter = () => { nav.setFocus(undefined); toggle("c:"+(folded.has("c:"+chapter) ? chapter : scope)); };
			const plan = nav.index.activePlan;
			const future = upcoming && plan?.chapter && plan.series === first.series && chapterKey(plan.chapter) === chapterKey(chapter)
				? [...plan.sections].filter(([n,t]) => !rows.some(row => row.title.includes(t) ||
					row.group === JSON.stringify([plan.series, chapterKey(chapter), n]))).map(([,t]) => t) : [];
			return <section key={scope} className="mb-1" data-testid="outline-chapter">
				{(source || peers.length > 1) && <div className="px-2 pt-2 text-xs text-muted-foreground">
					{source}{peers.length > 1 && " 课程 "+(peers.indexOf(rows)+1)}
				</div>}
				<div className="flex items-center gap-0.5" {...dragging("chapter",first.id)} {...drop(first,undefined,true)}>
					<Disclosure label={chapter} folded={closed} toggle={toggleChapter}/>
					<button className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1.5 text-left font-semibold hover:bg-accent"
						data-link-id={chapterLink?.id} title={chapterTarget ? "查看章节计划" : "展开或折叠章节"}
						onClick={() => chapterTarget ? nav.go(chapterTarget) : toggleChapter()}>
						{chapter}{chapterTarget && <CalendarDays className="size-3.5 text-primary" />}
						{chapterTarget && !resolvePassage(nav.index, chapterTarget) && <span className="text-xs">待修复</span>}</button>
					{plans.length > 1 && <select aria-label="章节计划原文" className="max-w-24 bg-background text-xs text-muted-foreground" value=""
						onChange={e => { const p = plans.find(item => item.target.partId === e.target.value); if (p) nav.go(p.target); }}>
						<option value="">原文 {plans.length}</option>{plans.map(p => <option key={p.target.partId} value={p.target.partId}>{p.title}</option>)}
					</select>}
				</div>
				{!closed && <div className="ml-3 border-l pl-1">
					{rows.map(row => {
						const ordinal = siblings.indexOf(row);
						const head = sectionPlan(row);
						const highlight = row.links.some(l => l.id === focus);
						const collapsed = !highlight && folded.has(row.id);
						const name = row.title.startsWith(chapter + " ") ? row.title.slice(chapter.length).trim() : row.title;
						const toggleRow = () => { nav.setFocus(undefined); toggle(row.id); };
						const onlyChapter = row.links.every(l => l.kind === "chapter-plan");
						if (onlyChapter && !manage) return null;
						// Only group adjacent entries. Never pull a later lecture ahead
						// of an intervening topic the learner deliberately placed there.
						const groups = new Map<string, LessonLink[]>();
						let run: LessonLink[] = [];
						if (!manage) for (const l of row.links) {
							if (l.hidden || l.kind === "section-plan" || l.kind === "chapter-plan") continue;
							if (!l.nodeId || !l.title || (l.kind !== "lesson" && l.kind !== "supplement")) { run = []; continue; }
							if (run[0]?.nodeId !== l.nodeId || run[0]?.title !== l.title || run[0]?.planId !== l.planId) run = [];
							run.push(l);
							groups.set(l.id,run);
						}
						const last = row.links.findIndex(l => l.kind === "assessment" || l.kind === "review");
						return <div key={row.id} data-testid="outline-row" className="mb-1">
							<div className="group/section flex items-center" {...(!onlyChapter && dragging("row",row.id))} {...drop(row)}>
								<Disclosure label={name} folded={collapsed} toggle={toggleRow}/>
								{manage && rename === "row"+row.id ? <Rename title={row.title} cancel={() => setRename("")}
									save={title=>nav.save({type:"save",id:row.id,title,chapter})}/> :
								<button data-testid="section-title" data-link-id={head?.id}
									className={cn("min-w-0 flex-1 rounded px-1 py-1.5 text-left break-words font-medium hover:bg-accent focus-visible:ring-1",
										head && (focus === head.id || current === head.id) && "bg-primary/10 text-primary")}
									title={head?.overview ? "查看本节路线与首讲" : head ? "跳到原始小节计划" : "未找到独立计划，点击展开或折叠"}
									onDoubleClick={() => { if (manage) setRename("row"+row.id); }}
									onClick={() => { if (!manage) { if (head) nav.go(head.target); else toggleRow(); } }}>
									{name}{head && <CalendarDays aria-label="小节计划" className="ml-1 inline size-3.5 text-primary" />}
									{head?.overview && <span className="ml-1 text-xs text-muted-foreground">含首讲</span>}
									{head && !resolvePassage(nav.index,head.target) && <span className="text-xs"> · 待修复</span>}
								</button>}
								<button aria-label={"小节菜单"+name} aria-expanded={sectionMenu === row.id}
									className={cn(small, sectionMenu !== row.id && "opacity-50 group-hover/section:opacity-100 focus:opacity-100")}
									onClick={() => setSectionMenu(sectionMenu === row.id ? "" : row.id)}><Ellipsis className="size-4"/></button>
							</div>
							{sectionMenu === row.id && <SectionMenu row={row} nav={nav} edit={edit} showPlan={showPlan} close={() => setSectionMenu("")}/>}
							{!collapsed && row.links.map((link,i) => {
								const valid = resolvePassage(nav.index,link.target);
								const label = lessonLabel(row,link);
								const repeated = groups.get(link.id);
								const grouped = repeated && repeated.length > 1 && repeated.includes(link);
								const repeatId = "r:"+row.id+":"+repeated?.[0]?.id;
								const groupHead = grouped && repeated[0] === link;
								const groupClosed = grouped && folded.has(repeatId) && !repeated.some(l => l.id === focus);
								const shown = manage || (link.hidden && focus === link.id) || (!link.hidden && link.kind !== "section-plan" && link.kind !== "chapter-plan");
								if (!shown && (link.hidden || !link.pages?.length)) return null;
								if (groupClosed && !groupHead) return null;
								return <div className={cn("ml-4",i === last && !manage && "mt-1 border-t pt-1")} key={link.id}>
									{groupHead && <button className="flex w-full items-center py-1 text-left text-[13px]" aria-expanded={!groupClosed}
										onClick={() => { nav.setFocus(undefined); toggle(repeatId); }}>
										<ChevronRight className={cn("size-4 shrink-0",!groupClosed && "rotate-90")}/>{link.title}（{repeated.length}）
									</button>}
									{shown && !groupClosed && <div {...drop(row,link.id)} className={cn("group flex items-center rounded-md",grouped && "ml-4")}>
										{manage && link.kind !== "chapter-plan" && <>
											<span {...dragging("lesson",link.id)} className="cursor-grab text-muted-foreground"><GripVertical className="size-4" /></span>
											<input aria-label={"选择"+label} type="checkbox" checked={selected.includes(link.id)}
												onChange={e => setSelected(e.target.checked ? [...selected,link.id] : selected.filter(id => id !== link.id))}/>
										</>}
										{manage && rename === "link"+link.id ? <Rename title={link.title || row.title} cancel={()=>setRename("")}
											save={title=>nav.save({type:"link", id:row.id, linkId:link.id, title, kind:link.kind ?? "lesson"})}/> :
										<button type="button" data-testid="lesson-title" data-link-id={link.id} disabled={!valid && !manage}
											aria-current={link.id === current ? "step" : undefined} title={label}
											className={cn("min-w-0 flex-1 break-words rounded px-2 py-1.5 text-left text-[13px] leading-5 hover:bg-accent disabled:opacity-60",
												(link.id === focus || link.id === current) && "bg-primary/10 text-primary", link.hidden && "opacity-60")}
											onDoubleClick={() => { if (manage) setRename("link"+link.id); }}
											onClick={() => { if (!manage) nav.go(link.target); }}>
											{grouped ? link.kind === "supplement" ? "补充讲解 · "+(repeated.indexOf(link)+1) :
												link.order === Math.min(...repeated.map(l=>l.order ?? Infinity)) ? "首次讲解" : "再次讲解 "+(repeated.indexOf(link)+1) : label}
											{(link.kind === "review" || link.kind === "assessment") && !label.includes(kindNames[link.kind]) &&
												<span className="ml-1 text-xs text-muted-foreground">{kindNames[link.kind]}</span>}
											{link.id === current && <span className="ml-1 rounded border border-primary/30 px-1 text-xs">当前</span>}
											{link.hidden && " · 已隐藏"}{!valid && " · 待修复"}
										</button>}
										{!nav.damaged && <button className={cn(small, !manage && menu !== link.id && "opacity-0 group-hover:opacity-100 focus:opacity-100")}
											aria-label={"整理"+label} onClick={() => setMenu(menu === link.id ? "" : link.id)}><Ellipsis className="size-4" /></button>}
									</div>}
									{manage && shown && link.kind !== "chapter-plan" && <div className="ml-6 flex text-muted-foreground">
										{[-1,1].map(by => <button key={by} className={small} disabled={locked || !row.links[i+by]}
											onClick={() => void nav.save({type:"arrange",links:[link.id],into:row.id,before:row.links[by < 0 ? i-1 : i+2]?.id})}>
											{by < 0 ? "上移" : "下移"}</button>)}
									</div>}
									{shown && menu === link.id && <LinkEditor nav={nav} row={row} link={link} edit={edit} showPlan={showPlan} close={() => setMenu("")}/>}
									{!groupClosed && <TextbookChips rowId={row.id} link={link} text={valid?.text} manage={manage} actions={nav} show={nav.textbook.show}/>}
								</div>;
							})}
							{manage && !onlyChapter && <div {...drop(row)} className="flex flex-wrap justify-end border-b pb-1 text-muted-foreground">
								{!!selected.length && selected.length < row.links.length && selected.every(id => row.links.some(l=>l.id===id)) &&
									<button className={small} disabled={locked} onClick={async () => {
										if (await nav.save({type:"arrange",links:selected,into:row.id,split:row.links.find(l=>l.id===selected[0])?.title || "新小节"})) setSelected([]);
									}}>拆为小节</button>}
								{row.links.length > 1 && <button className={small} disabled={locked}
									onClick={() => void nav.save({ type: "chronological", id: row.id })}>按原文顺序</button>}
								{!!selected.length && <button className={small+" text-primary"} disabled={locked} onClick={() => void reorder(row)}>移入本节</button>}
								<button className={small} disabled={locked || !ordinal} onClick={() => void nav.save({type:"move",id:row.id,by:-1})}>上移小节</button>
								<button className={small} disabled={locked || ordinal === siblings.length-1} onClick={() => void nav.save({type:"move",id:row.id,by:1})}>下移小节</button>
								<button className={small} disabled={locked} onClick={() => edit(row)}>修改</button>
							</div>}
						</div>;
					})}
					{future.map(t => <div key={t} className="px-3 py-1 text-muted-foreground">{t} · 暂无讲解</div>)}
				</div>}
			</section>;
		})}
	</div>;
}
