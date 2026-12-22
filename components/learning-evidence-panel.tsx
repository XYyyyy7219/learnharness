"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, X } from "lucide-react";
import { evidenceAxes, evidenceSupport, learningEvidence, lessonLabel, type EvidenceAnswer, type EvidenceAxis,
	type EvidenceNote, type LearningIndex, type LearningOutline, type LessonLink, type LhMessage, type OutlineEdit, type Passage } from "@/src/core";

type Report = ReturnType<typeof learningEvidence>;
type Section = Report["sections"][number];
interface Navigation {
	index: LearningIndex;
	outline: LearningOutline;
	saving: boolean;
	damaged: boolean;
	notice: string;
	controls: ReactNode;
	save(edit: OutlineEdit): Promise<boolean>;
	go(target: Passage): void;
	showAnswer(key: string): void;
	setOpen(value: boolean): void;
}
const axes = Object.keys(evidenceAxes) as EvidenceAxis[];
const simple = "rounded px-2 py-1 text-xs hover:bg-accent disabled:opacity-50";
const field = "w-full rounded-md border bg-background px-2 py-1.5 text-sm";
const primary = "rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-50";
const meta = "text-xs leading-relaxed text-muted-foreground";

function preview(answer: EvidenceAnswer) {
	return [answer.question, answer.text.slice(0, 180), answer.images ? "图片 × " + answer.images : ""].filter(Boolean).join(" · ");
}

function Overview({ report, current, select }: { report: Report; current?: string; select(id: string): void }) {
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState("all");
	const { sections, plans } = report;
	const recorded = sections.filter(s => s.sources.length);
	const hasAnswer = (s: Section) => s.notes.some(n => n.answer) || s.checks.some(c => c.selectable);
	const gaps = plans.flatMap(p => p.gaps);
	const chapters = new Map<string, Section[]>();
	for (const section of sections) {
		const { row } = section;
		if (filter === "missing" && hasAnswer(section)) continue;
		if (filter === "feedback" && !section.feedback.length) continue;
		if (!(row.chapter + " " + row.title).includes(query.trim())) continue;
		const group = chapters.get(row.chapter) ?? [];
		group.push(section);
		chapters.set(row.chapter, group);
	}
	return <div className="space-y-4">
		<div className="rounded-lg border bg-muted/40 p-3">
			<div className="flex justify-between gap-3 text-xs">
				{[[recorded.length, "有原讲解"], [sections.filter(hasAnswer).length, "已关联作答"],
					[sections.filter(s => s.feedback.length).length, "有分项反馈"]].map(([count, label]) =>
					<div key={label}><strong className="block text-xl tabular-nums">{count}</strong>{label}</div>)}
			</div>
			<p className={meta + " mt-2 border-t pt-2"}>按目录小节统计。作答包括已提交的检查题和手动关联的回答，未评定掌握程度。</p>
		</div>
		{plans.length > 0 && <details className="text-xs">
			<summary className="cursor-pointer font-medium">计划中缺少原讲解的节点 · {gaps.length}</summary>
			<div className="mt-2 max-h-48 space-y-2 overflow-auto rounded-lg bg-muted/40 p-2">
				{!gaps.length && <p>有记录的计划节点均能定位讲解。</p>}
				{plans.map(({ plan, gaps }, i) => gaps.length > 0 && <div key={plan.id}>
					<p className={meta}>{plan.id === current ? "当前计划" : "历史计划 " + (i + 1)} · {plan.tree.nodes[0]?.title}</p>
					{gaps.map(node => <div key={node.id} className="py-0.5">{node.title}</div>)}
				</div>)}
				{!!gaps.length && <p className={meta}>可能是尚未讲授、主动略过或缺少关联，不能据此判断学习情况。</p>}
			</div>
		</details>}
		<div className="flex gap-2">
			<input type="search" className={field + " min-w-0"} aria-label="查找小节" placeholder="查找章节或小节" value={query} onChange={e => setQuery(e.target.value)} />
			<select aria-label="筛选证据" className="rounded-md border bg-background px-1 text-xs" value={filter} onChange={e => setFilter(e.target.value)}>
				<option value="all">全部小节</option><option value="missing">未关联作答</option><option value="feedback">有分项反馈</option>
			</select>
		</div>
		{!chapters.size && <p className={meta}>{sections.length ? "没有匹配的小节。" : "还没有可定位的教学记录。旧会话可以先在目录补建小节。"}</p>}
		{Array.from(chapters, ([chapter, items]) => <section key={chapter}>
			<h3 className="mb-1 text-xs font-medium text-muted-foreground">{chapter}</h3>
			{items.map(s => <button key={s.row.id} type="button" data-testid="evidence-section" onClick={() => select(s.row.id)}
				className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left hover:bg-accent">
				<span className="min-w-0">
					<span className="block font-medium">{s.row.title}</span>
					<span className={meta}>{s.sources.length ? s.sources.length + " 段讲解" : "讲解待修复"}
						{hasAnswer(s) ? " · 已关联作答" : " · 未关联作答"}{s.feedback.length > 0 && " · 有分项反馈"}</span>
				</span><ChevronRight className="size-4 shrink-0 text-muted-foreground" />
			</button>)}
		</section>)}
	</div>;
}

function AnswerPicker({ report, section, axis, nav, close }: {
	report: Report; section: Section; axis: EvidenceAxis; nav: Navigation; close(): void;
}) {
	const [query, setQuery] = useState("");
	const [limit, setLimit] = useState(30);
	const [selected, setSelected] = useState<EvidenceAnswer>();
	const [support, setSupport] = useState<EvidenceNote["support"]>("未记录");
	const candidates = useMemo(() => Array.from(report.answers.values()).reverse().filter(a => a.selectable &&
		(!query.trim() || a.text.includes(query.trim()) || a.question?.includes(query.trim()))), [report, query]);
	const owner = section.notes.find(item => item.note.axis === axis && item.note.answerId === selected?.id)?.link;
	const link = section.sources.find(source => source === owner) ??
		section.sources.find(source => source.id === selected?.lessonId) ?? section.sources[0];
	const save = async () => {
		if (!link || !selected || report.answers.get(selected.id) !== selected) return;
		if (await nav.save({ type: "record-evidence", id: section.row.id, linkId: link.id,
			note: { answerId: selected.id, signature: selected.signature(), axis, support } })) close();
	};
	return <div className="space-y-2">
		<p className="text-xs text-muted-foreground">{section.row.title}</p>
		<h3 className="font-medium">{axis} · {evidenceAxes[axis]} · 关联作答</h3>
		{selected && report.answers.get(selected.id) === selected ? <>
			<div className="max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 text-xs">
				{selected.question && <p className="mb-2 text-muted-foreground">{selected.question}</p>}
				{selected.text}{!!selected.images && <p>附图 {selected.images} 张，内容请回到原消息核对。</p>}
			</div>
			<label className="block text-xs">作答与帮助情况（自己标记）
				<select className={field + " mt-1"} value={support} onChange={e => setSupport(e.target.value as EvidenceNote["support"])}>
					{evidenceSupport.map(s => <option key={s}>{s}</option>)}
				</select>
			</label>
			<div className="flex justify-between"><button type="button" className={simple} onClick={() => setSelected(undefined)}>重新选择</button>
				<button type="button" className={primary} disabled={nav.saving || !link} onClick={save}>确认关联</button></div>
		</> : <>
			<p className={meta}>仅显示本会话的发言和已答题卡。请选择你实际提交的作答，分段提交可以逐条关联。</p>
			<input type="search" aria-label="查找我的作答" placeholder="输入题目或作答片段" className={field} value={query}
				onChange={e => { setQuery(e.target.value); setLimit(30); }} />
			{!candidates.length && <p className={meta}>没有匹配的作答。</p>}
			{candidates.slice(0, limit).map(a => <div key={a.id} className="flex items-start gap-1 border-b pb-1">
				<button type="button" className="min-w-0 flex-1 rounded p-1 text-left text-xs hover:bg-accent" onClick={() => {
					setSelected(a);
					setSupport(section.notes.find(n => n.note.axis === axis && n.answer?.id === a.id)?.note.support ?? "未记录");
				}}><span className="line-clamp-3 break-words">{preview(a)}</span></button>
				<button type="button" className={simple} onClick={() => nav.showAnswer(a.key)}>原文</button>
			</div>)}
			{candidates.length > limit && <button type="button" className={simple} onClick={() => setLimit(limit + 30)}>更早的作答</button>}
		</>}
		<button type="button" className={simple} disabled={nav.saving} onClick={close}>取消</button>
	</div>;
}

function LinkedAnswer({ note, answer, link, nav, rowId }: Section["notes"][number] & { nav: Navigation; rowId: string; link: LessonLink }) {
	const [confirm, setConfirm] = useState(false);
	const [editing, setEditing] = useState(false);
	return <div className="border-t py-1.5">
		<div className="flex items-center justify-between">
			<span className={meta}>个人标记 · {note.support}</span>
			{answer && !nav.damaged && <button type="button" className={simple + " ml-auto"} disabled={nav.saving}
				onClick={() => setEditing(!editing)}>{editing ? "取消" : "修改"}</button>}
			{!nav.damaged && <button type="button" className={simple} disabled={nav.saving} onBlur={() => setConfirm(false)}
				onClick={() => confirm ? void nav.save({ type: "remove-evidence", id: rowId, linkId: link.id, note }) : setConfirm(true)}>{confirm ? "确认解除" : "解除"}</button>}
		</div>
		{editing && answer && <select className={field + " mb-2"} value={note.support} disabled={nav.saving} aria-label="修改帮助情况"
			onChange={async e => {
				const support = e.target.value as EvidenceNote["support"];
				if (await nav.save({ type: "record-evidence", id: rowId, linkId: link.id, note: { ...note, support } })) setEditing(false);
			}}>
			{evidenceSupport.map(s => <option key={s}>{s}</option>)}
		</select>}
		{answer ? <button type="button" className="w-full text-left text-xs hover:underline" onClick={() => nav.showAnswer(answer.key)}>
			<span className="line-clamp-3 break-words">{preview(answer)}</span><span className="text-primary">查看原作答 ↗</span>
		</button> : <p className={meta}>原作答已变更或缺失，请重新关联。</p>}
	</div>;
}

function Detail({ section, report, nav }: { section: Section; report: Report; nav: Navigation }) {
	const [picker, setPicker] = useState<EvidenceAxis>();
	if (picker) return <AnswerPicker section={section} report={report} nav={nav} axis={picker} close={() => setPicker(undefined)} />;
	return <div className="space-y-3">
		<div><div className={meta}>{section.row.chapter}</div><h3 className="text-base font-semibold">{section.row.title}</h3>
			<div className="mt-1 flex flex-wrap gap-1">
				{section.sources.map(link => <button type="button" className={simple + " border"} key={link.id} onClick={() => nav.go(link.target)}>
					{section.sources.length > 1 ? lessonLabel(section.row, link) : "原讲解"} ↗</button>)}
				{!section.sources.length && <p className={meta}>原讲解缺失，请从目录修复。</p>}
			</div>
		</div>
		{axes.map(axis => {
			const lines = section.feedback.filter(f => f.axis === axis);
			const notes = section.notes.filter(n => n.note.axis === axis);
			return <section key={axis} data-evidence-axis={axis} className="space-y-2 rounded-lg border p-3">
				<div className="flex items-center justify-between gap-1">
					<h4 className="font-medium"><span className="mr-2 font-mono text-primary">{axis}</span>{evidenceAxes[axis]}</h4>
					{!nav.damaged && !!section.sources.length && <button type="button" className={simple + " text-primary"} onClick={() => setPicker(axis)}>关联作答</button>}
				</div>
				{!lines.length && <p className={meta}>{notes.some(n => n.answer) ? "已关联作答，尚无分项反馈。" : "尚未验证"}</p>}
				{lines.map((line, i) => <button type="button" key={line.target.partId + i} className="block w-full rounded bg-muted/50 p-2 text-left hover:bg-accent"
					onClick={() => nav.go(line.target)}><span className={meta}>教师原文 ↗</span>
					<span className="line-clamp-4 break-words text-xs leading-relaxed">{line.text}</span>
				</button>)}
				{notes.map(n => <LinkedAnswer key={JSON.stringify([n.link.id, n.note.answerId])} {...n} nav={nav} rowId={section.row.id} />)}
			</section>;
		})}
		{!!section.checks.length && <div>
			<h4 className="font-medium">随堂题卡</h4>
			{section.checks.map(answer => <button type="button" key={answer.id} className="block w-full rounded p-2 text-left text-xs hover:bg-accent"
				onClick={() => nav.showAnswer(answer.key)}><span className="text-primary">{answer.result} ↗</span>
				<span className="mt-1 line-clamp-2">{answer.question}</span></button>)}
		</div>}
		<p className={meta}>仅摘录当前讲解范围内明确标注的分项反馈。教师原文和题卡结果都可回看，未自动归类普通发言。</p>
	</div>;
}

export function LearningEvidencePanel({ nav, messages, back }: { nav: Navigation; messages: readonly LhMessage[]; back(): void }) {
	const report = useMemo(() => learningEvidence(messages, nav.index, nav.outline), [messages, nav.index, nav.outline]);
	const [selected, setSelected] = useState("");
	const section = report.sections.find(s => s.row.id === selected);
	return <aside aria-label="学习证据" className="absolute inset-y-0 left-0 z-20 flex w-96 max-w-full flex-col border-r bg-background text-sm shadow-lg"
		onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); nav.setOpen(false); } }}>
		<header className="flex items-center gap-2 border-b px-3 py-2">
			<button type="button" className={simple + " flex items-center gap-1"} onClick={() => section ? setSelected("") : back()}>
				<ArrowLeft className="size-3.5" />{section ? "全部小节" : "目录"}</button>
			<h2 className="flex-1 font-semibold">{section ? "测评证据" : "学习覆盖与证据"}</h2>
			<button type="button" aria-label="关闭学习证据" className={simple} onClick={() => nav.setOpen(false)}><X className="size-4" /></button>
		</header>
		<div key={selected} className="min-h-0 flex-1 overflow-y-auto p-4">
			{section ? <Detail section={section} nav={nav} report={report} /> :
				<Overview report={report} select={setSelected} current={nav.index.activePlan?.id} />}
		</div>
		{nav.notice && <div role="status" className="p-2 text-xs">{nav.notice}</div>}
		<footer className="flex flex-wrap justify-between border-t p-2">{nav.controls}</footer>
	</aside>;
}
