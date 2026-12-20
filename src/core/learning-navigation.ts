import type { PlanTree } from "./contracts/plan.ts";
import type { TextbookPage } from "./textbook-pages.ts";
import type { EvidenceNote } from "./learning-evidence.ts";
import { confirmedLessonPositions } from "./contracts/plan.ts";
import { sendToUserText, type LhMessage } from "./native-messages.ts";
import { readPluginQuestionMessageAnnotation } from "./plugin-questions.ts";
import { normalizeQuizType } from "./question-core.ts";
import { createTree } from "./plan-tree.ts";

// IDs belong to one chat. A plan is an occurrence, never a version or slug.
export interface Passage { messageId: string; partId: string; signature: string }
export interface LessonLink {
	id: string;
	planId?: string;
	nodeId?: string;
	target: Passage;
	pages?: TextbookPage[];
	evidence?: EvidenceNote[];
}
export interface OutlineRow {
	id: string;
	chapter: string;
	title: string;
	links: LessonLink[];
}
export interface LearningOutline { version: 1; revision: number; rows: OutlineRow[] }
export interface LessonPlan {
	id: string;
	tree: PlanTree;
	current: string | null;
	visited: Set<string>;
}
export interface LearningIndex {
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
	if (data?.version !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 0 || !Array.isArray(data.rows)) return false;
	const rows = new Set<string>(), links = new Set<string>();
	for (const row of data.rows) {
		if (!row || !nonempty(row.id) || rows.has(row.id) || !nonempty(row.chapter) || !nonempty(row.title)
			|| !Array.isArray(row.links) || !row.links.length) return false;
		rows.add(row.id);
		for (const link of row.links) {
			if (!link || !nonempty(link.id) || links.has(link.id) || !nonempty(link.target?.messageId)
				|| !nonempty(link.target.partId) || !nonempty(link.target.signature)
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

function chapterNumber(n: string) {
	const digits = "零一二三四五六七八九";
	const value = Number(n);
	if (!(value > 0 && value < 100)) return n;
	return (value >= 10 ? (value >= 20 ? digits[Math.floor(value / 10)] : "") + "十" : "") + (value % 10 ? digits[value % 10] : "");
}
function sectionOf(label: string, text: string) {
	const heading = text.split("\n", 1)[0]!.replace(/^[#*\s]+|[*\s]+$/g, "");
	const numbered = /^(?:第[一二三四五六七八九十百〇零\d]+章[\s·:：-]*)?(?:§\s*)?(\d{1,3})[.．](\d{1,3})(?!\d)/;
	const source = numbered.test(label) ? label : numbered.test(heading) && heading.length <= 80 ? heading : label;
	const match = numbered.exec(source);
	if (match) {
		const key = match[1] + "." + match[2];
		const title = source.slice(match[0].length).replace(/^(?:[.．]\d+)+/, "").replace(/^[\s·:：-]+/, "");
		return { chapter: "第" + chapterNumber(match[1]!) + "章", title: key + (title ? " " + title : ""), key };
	}
	const chapter = /^(第[一二三四五六七八九十百〇零\d]+章)/.exec(label)?.[1];
	return { chapter: chapter ?? "未标明章节", title: label, key: undefined };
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
	const index: LearningIndex = { plans: [], markers: new Map(), passages: new Map(), checks: new Map(), rows: [] };
	const seen = new Set<string>(), duplicate = new Set<string>();
	for (const m of messages) {
		if (seen.has(m.id)) duplicate.add(m.id);
		seen.add(m.id);
	}
	const positions = confirmedLessonPositions(messages);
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
	let pending: { id: string; nodeId: string } | undefined;
	let preceding: Passage | undefined, lastSection: string | undefined;
	let bound = false;
	const enter = (nodeId: string, id: string, explicit = false) => {
		pending = undefined;
		if (!plan?.tree.nodes.some(n => n.id === nodeId)) return;
		if (plan.current !== nodeId) {
			if (plan.current) plan.visited.add(plan.current);
			plan.current = nodeId;
			index.current = undefined;
			bound = false;
		}
		if (!bound || explicit) pending = { id, nodeId };
	};
	const bind = (target: Passage, text: string) => {
		if (!plan || !pending) return;
		const { id, nodeId } = pending;
		const node = plan.tree.nodes.find(n => n.id === nodeId)!;
		const section = sectionOf(node.title.trim(), text);
		const link = { id, planId: plan.id, nodeId, target };
		const prior = index.rows.at(-1);
		// L3 units under a single numbered section share a row, but each
		// original entry point survives. A fresh plan starts a new occurrence.
		if (prior && prior.links[0]?.planId === plan.id && ((section.key && lastSection === section.key) || prior.links.at(-1)?.nodeId === nodeId)) {
			prior.links.push(link);
		} else index.rows.push({ id, chapter: section.chapter, title: section.title, links: [link] });
		lastSection = section.key;
		index.current = id;
		bound = true;
		pending = undefined;
	};
	for (const m of messages) {
		if (m.role === "user") { pending = preceding = undefined; continue; }
		if (m.role === "toolResult" && m.toolName === "plan_init") {
			const result = m.details as { ok?: boolean; tree?: PlanTree } | undefined;
			if (m.isError || result?.ok !== true) continue;
			pending = preceding = index.current = undefined;
			const tree = readLessonTree(result.tree);
			plan = tree && nonempty(m.id) && !duplicate.has(m.id) ? { id: m.id, tree, current: null, visited: new Set() } : undefined;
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
				bind(target, text);
				index.passages.set(partId, { ...target, text, lessonId: index.current });
				preceding = target;
				continue;
			}
			if (block.type !== "toolCall" || !plan) continue;
			const id = JSON.stringify([plan.id, m.id, block.id]);
			const annotation = readPluginQuestionMessageAnnotation(m, i);
			if (block.name === "lesson_position" && annotation.status === "absent") {
				const nodeId = positions.get(block);
				if (nodeId) enter(nodeId, id, true);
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

/** Append by immutable event identity, retaining missing targets for repair.
 * Never replace a manual title, order, grouping, or repaired binding. */
export function accumulateOutline(saved: LearningOutline | undefined, index: LearningIndex): LearningOutline {
	const existing = validOutline(saved) ? saved : { version: 1 as const, revision: 0, rows: [] };
	const rows = existing.rows.slice();
	const owners = new Map<string, number>();
	rows.forEach((row, i) => row.links.forEach(link => owners.set(link.id, i)));
	for (const row of index.rows) {
		const extra = row.links.filter(link => !owners.has(link.id));
		if (!extra.length) continue;
		const owner = owners.get(row.id);
		if (owner === undefined) rows.push({ ...row, links: extra });
		else rows[owner] = { ...rows[owner]!, links: [...rows[owner]!.links, ...extra] };
	}
	return { ...existing, rows };
}

export function planTargets(index: LearningIndex, outline: LearningOutline, plan?: LessonPlan) {
	const targets = new Map<string, Passage>();
	if (!plan) return targets;
	const links = new Map(outline.rows.flatMap(row => row.links.map(link => [link.id, link] as const)));
	// Chronological evidence, independent of the user's directory order.
	for (const row of index.rows) for (const event of row.links) {
		if (event.planId !== plan.id || !event.nodeId || targets.has(event.nodeId)) continue;
		const link = links.get(event.id);
		if (link && resolvePassage(index, link.target)) targets.set(event.nodeId, link.target);
	}
	for (const link of links.values()) {
		if (link.id.startsWith("manual:") && link.planId === plan.id && link.nodeId && resolvePassage(index, link.target)) {
			targets.set(link.nodeId, link.target);
		}
	}
	return targets;
}
