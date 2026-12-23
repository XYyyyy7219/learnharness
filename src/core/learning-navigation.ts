import { buildLessonPlan, chapterHeading, chapterKey, identifyLesson, locationOf, lessonKinds, type LessonKind, type LessonLocation, type PlanLocation, type ChapterEntry } from "./navigation-structure.ts";
import type { PlanTree } from "./contracts/plan.ts";
import type { TextbookPage } from "./textbook-pages.ts";
import type { EvidenceNote } from "./learning-evidence.ts";
import { confirmedLessonPositions, isPlanningPosition } from "./contracts/plan.ts";
import { sendToUserText, type LhMessage } from "./native-messages.ts";
import { readPluginQuestionMessageAnnotation } from "./plugin-questions.ts";
import { normalizeQuizType } from "./question-core.ts";
import { createTree } from "./plan-tree.ts";

// IDs belong to one chat. A plan is an occurrence, never a version or slug.
export interface Passage { messageId: string; partId: string; signature: string }
export interface LessonLink {
	order?: number;
	edited?: boolean;
	overview?: boolean;
	title?: string;
	kind?: LessonKind;
	hidden?: boolean;
	id: string;
	planId?: string;
	nodeId?: string;
	target: Passage;
	pages?: TextbookPage[];
	evidence?: EvidenceNote[];
}
export interface OutlineRow {
	series?: string;
	book?: string;
	edition?: string;
	edited?: boolean;
	group?: string;
	preferredPlan?: string;
	id: string;
	chapter: string;
	title: string;
	links: LessonLink[];
}
export interface LearningOutline { version: 1; navigation?: 2; structure?: 1; revision: number; rows: OutlineRow[]; chapters?: ChapterEntry[] }
export interface LessonPlan extends PlanLocation {
	series: string;
	chapter?: string;
	revision: number;
	inherited: Set<string>;
	sections: Map<string, string>;
	id: string;
	tree: PlanTree;
	current: string | null;
	visited: Set<string>;
}
export interface LearningIndex {
	chapters: ChapterEntry[];
	plans: LessonPlan[];
	activePlan?: LessonPlan;
	markers: Map<string, string>;
	passages: Map<string, Passage & { text: string; lessonId?: string }>;
	checks: Map<string, string>;
	rows: OutlineRow[];
	current?: string;
}

const nonempty = (v: unknown): v is string => typeof v === "string" && !!v.trim();
export function validOutline(value: unknown): value is LearningOutline {
	const data = value as LearningOutline | undefined;
	if (data?.version !== 1 || (data.structure !== undefined && data.structure !== 1) ||
		(data.navigation !== undefined && data.navigation !== 2) || !Number.isSafeInteger(data.revision) || data.revision < 0 || !Array.isArray(data.rows)) return false;
	const rows = new Set<string>(), links = new Set<string>();
	if (data.chapters !== undefined && (!Array.isArray(data.chapters) || !data.chapters.every(c =>
		c && nonempty(c.chapter) && nonempty(c.title) && nonempty(c.target?.messageId) && nonempty(c.target.partId)
		&& nonempty(c.target.signature)))) return false;
	for (const row of data.rows) {
		if (!row || !nonempty(row.id) || rows.has(row.id) || !nonempty(row.chapter) || !nonempty(row.title)
			|| [row.group, row.series, row.book, row.edition, row.preferredPlan].some(v => v !== undefined && !nonempty(v))
			|| !Array.isArray(row.links) || !row.links.length) return false;
		rows.add(row.id);
		for (const link of row.links) {
			if (!link || !nonempty(link.id) || links.has(link.id) || !nonempty(link.target?.messageId)
				|| !nonempty(link.target.partId) || !nonempty(link.target.signature)
				|| (link.overview !== undefined && typeof link.overview !== "boolean")
				|| (link.order !== undefined && (!Number.isSafeInteger(link.order) || link.order < 0))
				|| (link.hidden !== undefined && typeof link.hidden !== "boolean")
				|| (link.kind !== undefined && !lessonKinds.includes(link.kind)) || (link.title !== undefined && !nonempty(link.title))
				|| (link.planId !== undefined && !nonempty(link.planId)) || (link.nodeId !== undefined && !nonempty(link.nodeId))) return false;
			links.add(link.id);
		}
	}
	return true;
}

// Detect edits or a shifted text block inside a surviving native message.
// The signature is a change detector only, never a way to search for a target.
export function passageSignature(text: string) {
	let hash = 2166136261;
	for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
	return text.length + ":" + (hash >>> 0);
}
export function resolvePassage(index: LearningIndex, target?: Passage) {
	if (!target) return;
	const match = index.passages.get(target.partId);
	if (match?.messageId === target.messageId && match.signature === target.signature) return match;
}

export function readLessonTree(value: unknown): PlanTree | undefined {
	const tree = value as PlanTree;
	if (!Array.isArray(tree?.nodes) || !tree.nodes.length || !Array.isArray(tree.edges)
		|| !tree.nodes.every(n => nonempty(n?.title) && nonempty(n.id))) return;
	try { return createTree(tree.nodes, tree.edges); } catch { return; }
}

/** Only durable, successful plan receipts start scopes. Only visible assistant
 * prose may finish a binding. No inference from titles, timestamps or proximity
 * across an unrelated learner turn. */
export function indexLearning(messages: readonly LhMessage[]): LearningIndex {
	const index: LearningIndex = { plans: [], chapters: [], markers: new Map(), passages: new Map(), checks: new Map(), rows: [] };
	const seen = new Set<string>(), duplicate = new Set<string>();
	for (const m of messages) {
		if (seen.has(m.id)) duplicate.add(m.id);
		seen.add(m.id);
	}
	const positions = confirmedLessonPositions(messages, true);
	// Do not let a rejected native check borrow a preceding explanation.
	const rejectedCalls = new Set<object>();
	const calls = new Map<string, object>();
	for (const m of messages) {
		if (m.role === "user" || m.role === "assistant") calls.clear();
		if (m.role === "assistant") for (const block of m.content) {
			if (block.type === "toolCall") calls.set(block.id, block);
		}
		if (m.role === "toolResult" && m.isError && calls.has(m.toolCallId)) rejectedCalls.add(calls.get(m.toolCallId)!);
	}
	const failed = new Set(messages.flatMap(m => m.role === "toolResult" && m.toolName === "send_to_user" && m.isError ? [m.toolCallId] : []));
	let plan: LessonPlan | undefined, planCallId: string | undefined;
	let pending: { id: string; nodeId: string; location: LessonLocation } | undefined;
	let preceding: Passage | undefined;
	let bound = false;
	const advance = (nodeId: string) => {
		if (!plan) return;
		if (plan.current !== nodeId) {
			if (plan.current) plan.visited.add(plan.current);
			plan.current = nodeId;
			index.current = undefined;
			bound = false;
		}
	};
	const enter = (nodeId: string, id: string, location?: LessonLocation) => {
		pending = undefined;
		if (!plan?.tree.nodes.some(n => n.id === nodeId)) return;
		// Defer teaching progress until the visible passage has been classified.
		// A successful plan receipt by itself is never a lecture.
		if (!location) advance(nodeId);
		if (!bound || location) pending = { id, nodeId, location: location ?? {} };
	};
	const bind = (target: Passage, text: string) => {
		if (!plan || !pending) return;
		const { id, nodeId } = pending;
		const node = plan.tree.nodes.find(n => n.id === nodeId)!;
		const { chapter, title, group, kind, linkTitle, overview } = identifyLesson(plan, node.title.trim(), text, pending.location);
		const link: LessonLink = { id, planId: plan.id, nodeId, target, title: linkTitle, kind, order: index.passages.size, ...(overview && { overview }) };
		const prior = index.rows.at(-1);
		if (prior && kind !== "chapter-plan" && prior.links[0]?.kind !== "chapter-plan" &&
			((group && prior.group === group) || (!group && !prior.group && prior.links.at(-1)?.planId === plan.id && prior.links.at(-1)?.nodeId === nodeId))) {
			prior.links.push(link);
		} else index.rows.push({ id, group, chapter, title, links: [link], series: plan.series, book: plan.book, edition: plan.edition });
		if (!isPlanningPosition(link)) {
			advance(nodeId);
			index.current = id;
			bound = true;
		}
		pending = undefined;
		return link;
	};
	for (const m of messages) {
		if (m.role === "user") { pending = preceding = undefined; continue; }
		if (m.role === "toolResult" && m.toolName === "plan_init") {
			const result = m.details as { ok?: boolean; tree?: PlanTree } & PlanLocation | undefined;
			if (m.isError || result?.ok !== true) continue;
			pending = preceding = undefined;
			const tree = readLessonTree(result.tree);
			plan = tree && nonempty(m.id) && !duplicate.has(m.id) ? buildLessonPlan(m.id, tree, result, plan) : undefined;
			if (!plan?.current) index.current = undefined;
			bound = false;
			index.activePlan = plan;
			planCallId = m.toolCallId;
			if (plan) index.plans.push(plan);
			continue;
		}
		if (m.role === "custom" && m.customType === "plan-block" && plan && planCallId) {
			const details = m.details as { planCallId?: string } | undefined;
			if (details?.planCallId === planCallId) index.markers.set(m.id, plan.id);
		}
		if (m.role !== "assistant") continue;
		if (!nonempty(m.id) || duplicate.has(m.id) || m.stopReason === "error" || m.stopReason === "aborted") {
			pending = preceding = undefined;
			continue;
		}
		let textNo = 0;
		for (const [i, block] of m.content.entries()) {
			const text = block.type === "text" ? block.text : block.type === "toolCall" && !failed.has(block.id) ? sendToUserText(block) : undefined;
			if (typeof text === "string") {
				const partId = m.id + "-t" + textNo++;
				if (!text.trim()) continue;
				const target = { messageId: m.id, partId, signature: passageSignature(text) };
				// A short hand-off cannot become the permanent teaching entry.
				if (pending && /^(?:好的|明白|好[的]?[，,]\s*我们继续|我们继续|下面开始)[。！!，,：:\s]*$/.test(text.trim())) {
					index.passages.set(partId, { ...target, text });
					preceding = undefined;
					continue;
				}
				const chapter = pending?.location.kind === "chapter-plan" ? pending.location.chapter || plan?.chapter :
					/^\s*#{1,6}\s*第/.test(text) ? chapterHeading(text) : undefined;
				if (chapter) index.chapters.push({ chapter, series: plan?.chapter && chapterKey(plan.chapter) === chapterKey(chapter) ? plan.series : undefined,
					title: text.trim().split("\n", 1)[0]!.replace(/^#+\s*/, "").slice(0, 120), target });
				const attached = bind(target, text);
				index.passages.set(partId, { ...target, text, lessonId: attached?.id ?? index.current });
				preceding = target;
				continue;
			}
			if (block.type !== "toolCall" || !plan) continue;
			const id = JSON.stringify([plan.id, m.id, block.id]);
			const annotation = readPluginQuestionMessageAnnotation(m, i);
			if (block.name === "lesson_position" && annotation.status === "absent") {
				const nodeId = positions.get(block);
				if (nodeId) enter(nodeId, id, locationOf(block.arguments));
				else pending = undefined;
				preceding = undefined;
				continue;
			}
			const tag = (annotation.status === "posed" && annotation.snapshot.variant === "teach" ? annotation.snapshot.input :
				annotation.status === "absent" && (block.name === "quiz" || block.name === "explain") ? block.arguments : undefined) as
				{ nodeId?: unknown; type?: unknown } | undefined;
			if (!nonempty(tag?.nodeId)) continue;
			if (rejectedCalls.has(block)) { preceding = pending = undefined; continue; }
			const type = normalizeQuizType(tag.type);
			enter(tag.nodeId, id);
			if (type !== "predict") {
				if (preceding) {
					const passage = index.passages.get(preceding.partId)!;
					bind(preceding, passage.text);
					if (plan.current === tag.nodeId) passage.lessonId = index.current;
				}
				pending = undefined;
			}
			if (plan.current === tag.nodeId && index.current && annotation.status === "absent") {
				index.checks.set(answerReadingKey(m.id, block.id), index.current);
			}
			preceding = undefined;
		}
	}
	return index;
}

export function answerReadingKey(messageId: string, callId: string) {
	return "answer:" + JSON.stringify([messageId, callId]);
}

// Enrich V1 links by event identity, never by title. A repaired target and
// all user-owned fields stay on their original link, even after a merge.
function upgradeRows(saved: LearningOutline, index: LearningIndex) {
	if (saved.structure === 1 || !saved.rows.length) return saved.rows.slice();
	const events = new Map(index.rows.flatMap(row => row.links.map(link => [link.id, { row, link }] as const)));
	const nodes = new Map(index.plans.map(p => [p.id, new Map(p.tree.nodes.map(n => [n.id, n.title]))]));
	const pending = new Set<string>();
	const result = saved.rows.map(row => {
		const groups = new Set<string>();
		const links = row.links.map(link => {
			const event = events.get(link.id);
			if (!event || link.target.partId !== event.link.target.partId || link.target.messageId !== event.link.target.messageId ||
				link.target.signature !== event.link.target.signature) return link;
			if (event.row.group) groups.add(event.row.group);
			return { ...link, order: link.order ?? event.link.order, title: link.title ?? event.link.title, kind: link.kind ?? event.link.kind,
				...(event.link.overview && !link.kind && { overview: true }) };
		});
		const first = links[0]!;
		const source = events.get(first.id)?.row;
		const group = groups.size === 1 && source && (row.chapter === "未标明章节" ||
			chapterKey(row.chapter) === chapterKey(source.chapter)) ? [...groups][0] : undefined;
		// Only absorb unmodified orphan rows. V1 did not store an edit flag.
		const context = { series: row.series ?? source?.series, book: row.book ?? source?.book, edition: row.edition ?? source?.edition };
		if (!row.edited && row.chapter === "未标明章节" && source?.group && group === source.group && links.every(l => l.kind && !l.edited) &&
			row.title === nodes.get(first.planId ?? "")?.get(first.nodeId ?? "")) {
			pending.add(row.id);
			return { ...row, ...context, group, links, chapter: source.chapter, title: source.title };
		}
		return { ...row, ...context, group: saved.navigation === 2 ? row.group : group, links };
	});
	const destinations = new Map<string, OutlineRow>();
	for (const row of result) if (row.group && !pending.has(row.id) && row.chapter !== "未标明章节") {
		destinations.set(row.group, row);
	}
	return result.filter(row => {
		if (!row.group || !pending.has(row.id)) return true;
		const parent = destinations.get(row.group);
		if (!parent) { destinations.set(row.group, row); return true; }
		parent.links.push(...row.links);
		return false;
	});
}

export function accumulateOutline(saved: LearningOutline | undefined, index: LearningIndex): LearningOutline {
	const existing: LearningOutline = validOutline(saved) ? saved : { version: 1, revision: 0, rows: [] };
	const rows = upgradeRows(existing, index);
	const owners = new Map<string, number>(), groups = new Map<string, number>();
	rows.forEach((row, i) => {
		row.links.forEach(link => owners.set(link.id, i));
		if (row.group && !groups.has(row.group)) groups.set(row.group, i);
	});
	for (const row of index.rows) {
		const extra = row.links.filter(link => !owners.has(link.id));
		if (!extra.length) continue;
		const owner = (row.group ? groups.get(row.group) : undefined) ?? owners.get(row.id);
		if (owner === undefined) {
			if (row.group) groups.set(row.group, rows.length);
			// A moved link can outlive its former row. Do not reuse its ID.
			rows.push({ ...row, id: extra[0]!.id, links: extra });
		} else rows[owner] = { ...rows[owner]!, links: [...rows[owner]!.links, ...extra] };
	}
	const chapters = new Map(existing.chapters?.map(c => [c.target.partId, c]));
	for (const entry of index.chapters) if (!chapters.has(entry.target.partId)) chapters.set(entry.target.partId, entry);
	return { ...existing, navigation: 2, structure: 1, rows, ...(chapters.size && { chapters: [...chapters.values()] }) };
}

export function planBindings(index: LearningIndex, outline: LearningOutline, plan?: LessonPlan) {
	const targets = new Map<string, Passage>();
	const choices = new Map<string, LessonLink[]>();
	if (!plan) return { targets, choices };
	const links = new Map(outline.rows.flatMap(row => row.links.map(link => [link.id, link] as const)));
	const chain = index.plans.filter(p => p.series === plan.series && p.revision <= plan.revision);
	const since = new Map<string, number>();
	for (const snapshot of chain) for (const n of snapshot.tree.nodes) {
		if (!snapshot.inherited.has(n.id)) since.set(n.id, snapshot.revision);
	}
	const revisions = new Map(chain.map(p => [p.id, p.revision]));
	const live = new Set(plan.tree.nodes.map(n => n.id));
	// Chronological, independent of directory order. Never borrow future
	// lectures for an archived snapshot or cross an intervening removal.
	const priority = new Map<string, number>();
	function take(link: LessonLink, manual = false) {
		const id = link.nodeId, rev = revisions.get(link.planId ?? "");
		if (!id || !live.has(id) || !rev || rev < (since.get(id) ?? Infinity)) return;
		if (link.kind && link.kind !== "lesson" && link.kind !== "supplement") return;
		const rank = manual ? 3 : link.kind === "supplement" ? 1 : 2;
		if (!resolvePassage(index, link.target)) return;
		if (!choices.has(id)) choices.set(id, []);
		choices.get(id)!.push(link);
		if (rank > (priority.get(id) ?? 0)) {
			targets.set(id, link.target);
			priority.set(id, rank);
		}
	}
	for (const row of index.rows) for (const event of row.links) {
		const link = links.get(event.id);
		if (link) take(link);
	}
	for (const link of links.values()) if (link.id.startsWith("manual:")) take(link, true);
	return { targets, choices };
}
export function planTargets(index: LearningIndex, outline: LearningOutline, plan?: LessonPlan) {
	return planBindings(index, outline, plan).targets;
}
