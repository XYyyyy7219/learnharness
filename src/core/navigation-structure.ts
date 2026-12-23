import type { PlanTree } from "./contracts/plan.ts";
import type { LessonPlan, LessonLink, Passage, OutlineRow } from "./learning-navigation.ts";

export const lessonKinds = ["chapter-plan", "section-plan", "lesson", "supplement", "assessment", "review"] as const;
export type LessonKind = typeof lessonKinds[number];
export type LessonLocation = { chapter?: string; section?: string; kind?: LessonKind; title?: string };
export type PlanLocation = { chapter?: string; change?: "new" | "revise"; book?: string; edition?: string; reason?: string };
export type ChapterEntry = { chapter: string; target: Passage; series?: string; title: string };

function clean(v: unknown) {
	return typeof v === "string" && v.trim().length <= 160 && !/[\r\n]/.test(v) ? v.trim() : "";
}
export function locationOf(raw: unknown): LessonLocation {
	const v = raw as LessonLocation | undefined;
	return { chapter: clean(v?.chapter), section: clean(v?.section), title: clean(v?.title),
		kind: v?.kind && lessonKinds.includes(v.kind) ? v.kind : undefined };
}

const digits = "零一二三四五六七八九";
function number(s: string) {
	if (/^\d+$/.test(s)) return String(Number(s));
	const t = s.replaceAll("〇", "零");
	if (/^[零一二三四五六七八九]?十[零一二三四五六七八九]?$/.test(t)) {
		const [a,b] = t.split("十");
		return String((a ? digits.indexOf(a) : 1) * 10 + (b ? digits.indexOf(b) : 0));
	}
	return t.length === 1 && digits.includes(t) ? String(digits.indexOf(t)) : s;
}
function chapterName(s: string) {
	const n = Number(s);
	if (!(n > 0 && n < 100)) return "第" + s + "章";
	return "第" + (n >= 10 ? (n >= 20 ? digits[Math.floor(n / 10)] : "") + "十" : "") + (n % 10 ? digits[n % 10] : "") + "章";
}
const chapterPattern = /^第\s*([一二三四五六七八九十百〇零\d]+)\s*章/;
export function chapterKey(text: string) {
	const n = chapterPattern.exec(text.trim())?.[1];
	return n ? number(n) : text.trim();
}
const trim = (s: string) => s.replace(/^[\s·:：|｜\-—「]+|[」\s]+$/g, "");
function parts(label: string) {
	const match = chapterPattern.exec(label);
	let chapter = match?.[0].replace(/\s/g, "");
	const content = trim(label.slice(match?.[0].length ?? 0));
	const decimal = /^(?:§\s*)?(\d{1,3})[.．](\d{1,3})(?!\d)((?:[.．]\d+)*)/.exec(content);
	if (decimal) {
		if (chapter && chapterKey(chapter) !== number(decimal[1]!)) return { chapter, name: content };
		chapter ??= chapterName(decimal[1]!);
		return { chapter, section: number(decimal[2]!), prefix: decimal[1] + "." + decimal[2],
			deep: !!decimal[3], name: trim(content.slice(decimal[0].length)) };
	}
	const section = /^(?:§\s*(\d+)|第\s*([一二三四五六七八九十百〇零\d]+)\s*节)/.exec(content);
	return { chapter, section: section && number(section[1] ?? section[2]!) || undefined,
		prefix: section?.[0].replace(/\s/g, ""), name: trim(content.slice(section?.[0].length ?? 0)) };
}

// Keep the original receipt ID for each snapshot. An inherited node must have
// survived every intervening revision, not merely have the same slug today.
export function buildLessonPlan(id: string, tree: PlanTree, raw: PlanLocation, prior?: LessonPlan): LessonPlan {
	const declared = clean(raw.chapter);
	const labels = tree.nodes.map(n => {
		const title = n.title.trim();
		const p = parts(title);
		if (declared && /^§\s*\d+[.．]/.test(title) && p.chapter && chapterKey(p.chapter) !== chapterKey(declared)) {
			return { ...p, chapter: declared, section: chapterKey(p.chapter), deep: true };
		}
		return p;
	});
	const chapters = new Map<string, string>();
	for (const p of labels) if (p.chapter) chapters.set(chapterKey(p.chapter), p.chapter);
	if (declared) chapters.set(chapterKey(declared), declared);
	const chapter = chapters.size === 1 ? [...chapters.values()][0] : undefined;
	const old = new Map(prior?.tree.nodes.map(n => [n.id, n.title]));
	const inherited = new Set<string>();
	let unchanged = 0;
	const book = clean(raw.book), edition = clean(raw.edition);
	const sameSource = (!book || !prior?.book || book === prior.book) &&
		(!edition || !prior?.edition || edition === prior.edition);
	if (sameSource && prior?.chapter && chapter && chapterKey(prior.chapter) === chapterKey(chapter) && raw.change !== "new") {
		for (const node of tree.nodes) {
			const previous = old.get(node.id);
			if (!previous) continue;
			if (previous === node.title) unchanged++;
			const before = parts(previous).section, after = parts(node.title).section;
			if (previous === node.title || (before && before === after) ||
				(raw.change === "revise" && !before && !after)) inherited.add(node.id);
		}
	}
	// Old plans lack a revision flag. Require a retained backbone AND an actual
	// extension; an identical fresh map alone is insufficient evidence.
	const ids = new Set(tree.nodes.map(n => n.id));
	const revised = prior && inherited.size > 0 && (raw.change === "revise" ||
		(unchanged > 0 && inherited.size >= old.size * 0.75 && tree.nodes.length > old.size && [...old.keys()].every(n => ids.has(n))));
	if (!revised) inherited.clear();
	const sections = new Map<string, string>();
	for (const p of labels) {
		if (!p.section || p.deep || !p.name || (!p.chapter && !chapter) || /^(?:补充|[（(])/.test(p.name)) continue;
		if (p.chapter && chapter && chapterKey(p.chapter) !== chapterKey(chapter)) continue;
		if ((p.chapter || declared) && !sections.has(p.section)) sections.set(p.section, p.prefix + " " + p.name);
	}
	return { id, tree, chapter: revised ? prior.chapter : chapter, series: revised ? prior.series : id,
		book: book || (revised ? prior.book : undefined), edition: edition || (revised ? prior.edition : undefined),
		reason: clean(raw.reason) || undefined,
		revision: revised ? prior.revision + 1 : 1, inherited, sections,
		current: revised && prior.current && inherited.has(prior.current) ? prior.current : null,
		visited: new Set(revised ? [...prior.visited].filter(n => inherited.has(n)) : []) };
}

function headings(text: string) {
	return text.slice(0, 800).trimStart().split("\n", 9).map(line => line.trim()).filter(Boolean)
		.filter((line,i) => !i || /^#{1,6}\s/.test(line)).map(line => line.replace(/^[#*\s]+|[*\s]+$/g, ""));
}
export function chapterHeading(text: string): string | undefined {
	const [first = "", second = ""] = headings(text);
	const chapter = parts(first).chapter;
	if (!chapter || parts(first).section) return;
	if (/(?:教学|学习)(?:计划|规划)|全章教学地图/.test(first) || /^本章阅读顺序/.test(second)) return chapter;
}

export function identifyLesson(plan: LessonPlan, label: string, text: string, loc: LessonLocation) {
	const lines = headings(text);
	const first = lines[0] ?? "";
	const explicit = loc.section ? parts(loc.section) : undefined;
	const rawNode = parts(label);
	const node = explicit?.section && /^§\s*\d+[.．]/.test(label) && rawNode.chapter &&
		chapterKey(rawNode.chapter) === explicit.section && (loc.chapter || plan.chapter) ?
		{...rawNode, chapter: loc.chapter || plan.chapter, section: explicit.section} : rawNode;
	// A teacher may label a unit of §3 as §3.1. Only disambiguate a
	// bare unit heading when the section itself has independent evidence.
	const known = explicit?.section ?? node.section;
	const unit = (s: string) => {
		const m = /^§\s*(\d+)[.．]\d+/.exec(s);
		return m && number(m[1]!) === known && !!(loc.chapter || node.chapter || plan.chapter);
	};
	const heading = lines.slice(0, 3).filter(s => !unit(s)).map(parts).find(p => p.section);
	const firstChapter = unit(first) ? undefined : parts(first).chapter;
	const source = loc.kind === "chapter-plan" ? undefined : explicit ?? (node.section ? node : heading);
	const chapter = loc.chapter || source?.chapter || node.chapter || firstChapter || plan.chapter || "未标明章节";
	const conflict = new Set([loc.chapter, explicit?.chapter, node.chapter, heading?.chapter, firstChapter, plan.chapter]
		.filter((v): v is string => !!v).map(chapterKey)).size > 1 ||
		new Set([explicit?.section, node.section, heading?.section].filter(Boolean)).size > 1;
	const key = conflict ? undefined : source?.section || loc.section;
	const group = key && chapter !== "未标明章节" ? JSON.stringify([plan.series, chapterKey(chapter), key]) : undefined;
	const sectionTitle = loc.section || (source?.section && plan.sections.get(source.section)) ||
		(source?.prefix && chapter !== "未标明章节" ? source.prefix + (source.name ? " " + source.name : "") : label);
	// A legacy introduction sometimes contains both the route and a first
	// lecture. Keep one receipt with two entry points, never duplicate coverage.
	const intro = !loc.kind && key && (lines.includes("本章阅读顺序") ||
		(parts(first).section === key && /阅读范围/.test(text.slice(0, 220)))) ? text.slice(0, 4000) : "";
	const route = intro.split("\n").some(h => /^#{1,6}\s/.test(h) &&
		parts(h.replace(/^#+\s*/, "")).section === key && /本节路线\s*$/.test(h));
	const stage = /^#{1,6}\s+当前位置[：:]\s*(.+)$/m.exec(intro)?.[1]?.trim();
	const overview = !!stage && (route || /本节先.{0,120}再.{0,120}节末.{0,12}测/.test(intro));
	const isPlan = route || ((!parts(first).chapter || parts(first).section) &&
		/(?:学习计划|教学计划|小节计划|本节路线|本节学习计划)(?:\s*[(（].*|$)/.test(first));
	const kind = loc.kind ?? (overview ? "lesson" : isPlan && key ? "section-plan" :
		/(?:节末|小节)测评(?:批改|讲评)|(?:小节|节末)回顾/.test(first) ? "review" :
		/(?:节末|小节)测评$/.test(first) ? "assessment" :
		/^补充/.test(node.name) ? "supplement" : "lesson");
	const topic = (s: string) => s.replace(/^(?:当前位置|教学单元\s*\d*)[：:]\s*/, "").trim();
	const specific = (s: string) => !!s && !/^(?:讲解|教学单元|节点|未命名|第)\s*\d*[次讲]?$/.test(s);
	const caption = /^#{1,6}\s/.test(text.trimStart()) && topic(parts(first).name);
	const excerpt = first.length <= 72 && !/[$|\\]|^(?:好的|继续|下面|我们先|让我们|请看)/.test(first) ? first : "";
	const fallback = kind === "section-plan" ? "小节学习计划" : kind === "chapter-plan" ? "章节学习计划" :
		kind === "assessment" ? "小节测评" : kind === "review" ? "小节回顾" :
		specific(node.name) ? node.name : (caption && specific(caption) ? caption.slice(0,120) : excerpt || node.name || label);
	return { group, chapter: conflict ? "未标明章节" : chapter, title: conflict ? label : sectionTitle,
		kind, overview, linkTitle: loc.title && specific(loc.title) ? loc.title :
			(overview && stage && !route ? stage.slice(0, 120) : fallback) };
}

export function isLecture(link: LessonLink) {
	return !link.kind || link.kind === "lesson" || link.kind === "supplement";
}
export function sectionPlan(row: OutlineRow) {
	return row.links.find(l => !l.hidden && l.id === row.preferredPlan && l.kind === "section-plan") ??
		sectionVersions(row)[0] ??
		row.links.find(l => !l.hidden && l.overview);
}
export function sectionVersions(row: OutlineRow) {
	return row.links.filter(l => !l.hidden && l.kind === "section-plan")
		.sort((a,b) => (a.order ?? Infinity) - (b.order ?? Infinity));
}
export function chapterScope(row: OutlineRow) {
	const heading = row.chapter.trim();
	// Equivalent number spellings in one series are the same chapter.
	// Preserve a customized heading in full, including its distinguishing text.
	const key = chapterPattern.exec(heading)?.[0] === heading ? "第" + chapterKey(heading) + "章" : row.chapter;
	return JSON.stringify([row.series ?? "", key]);
}
export function textbookName(p: {book?: string; edition?: string}) {
	return [p.book, p.edition].filter(Boolean).join(" · ");
}
export function lessonLabel(row: OutlineRow, link: LessonLink) {
	const label = link.title || row.title;
	const same = row.links.filter(l => (l.title || row.title) === label)
		.sort((a,b) => (a.order ?? Infinity) - (b.order ?? Infinity));
	return same.length <= 1 ? label : label + " · 第" + (same.indexOf(link) + 1) + "次";
}
