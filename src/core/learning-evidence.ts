import { answerReadingKey, passageSignature, resolvePassage, type LearningIndex, type LearningOutline, type LessonLink, type Passage } from "./learning-navigation.ts";
import { isLecture } from "./navigation-structure.ts";
import type { LhMessage } from "./native-messages.ts";
import type { QuestionAnswerData } from "./question-core.ts";
import { readPluginQuestionMessageAnnotation } from "./plugin-questions.ts";

export const evidenceAxes = { A: "概念理解", B: "独立推导", C: "解题应用" } as const;
export type EvidenceAxis = keyof typeof evidenceAxes;
export const evidenceSupport = ["未记录", "独立完成", "提示后完成", "仅有思路", "看过解析", "未完成", "H1", "H2", "H3", "H4"] as const;
export interface EvidenceNote {
	axis: EvidenceAxis;
	answerId: string;
	signature: string;
	support: typeof evidenceSupport[number];
}
export function validEvidenceNote(note: EvidenceNote): boolean {
	return !!note && typeof note.axis === "string" && Object.hasOwn(evidenceAxes, note.axis)
		&& typeof note.answerId === "string" && !!note.answerId && typeof note.signature === "string" && !!note.signature
		&& evidenceSupport.includes(note.support);
}
export function notesFor(link: LessonLink) {
	return Array.isArray(link.evidence) ? link.evidence.filter(validEvidenceNote) : [];
}

export interface EvidenceAnswer {
	id: string;
	key: string;
	text: string;
	images: number;
	question?: string;
	result?: string;
	lessonId?: string;
	selectable: boolean;
	// Only fingerprint records actually linked or selected. Many chats include large scans.
	signature(): string;
}

export interface FeedbackLine {
	axis: EvidenceAxis;
	text: string;
	target: Passage;
}

// These are excerpts of a teacher's account, never grades. Avoid treating
// exam questions, an announced rubric, or example code as learner answers.
export function feedbackLines(text: string, target: Passage, section?: string): FeedbackLine[] {
	if (!/[ABC]/.test(text) || !/(?:概念理解|独立推导|解题应用)/.test(text)) return [];
	const rows: FeedbackLine[] = [];
	let fence = "", heading = false, rubric = false;
	for (const line of text.split(/\r?\n/)) {
		const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
		if (marker) {
			if (!fence) fence = marker;
			else if (marker.startsWith(fence)) fence = "";
			continue;
		}
		if (fence || /^\s*>/.test(line)) continue;
		const clean = line.replace(/\*\*|__/g, "").replace(/^[\s#•｜|+-]+/, "").trim();
		if (/^(?:小节)?(?:测评蓝图|测评目标|评分标准|测评预告|评分细则)/.test(clean)) rubric = true;
		if (/^(?:§?\s*\d+[.．]\d+\s*[·|｜-]?\s*)?(?:小节)?(?:学习回顾|测评反馈|测评结果|作答反馈|批改记录|分项反馈|测评回顾)/.test(clean)) {
			// A named retrospective may concern an earlier chapter. Never use
			// a section number alone to redirect it to some other lesson.
			const references = clean.match(/\d{1,3}[.．]\d{1,3}/g);
			if (references?.some(n => n.replace("．", ".") !== section)) return [];
			heading = true;
			rubric = false;
			continue;
		}
		if (rubric) continue;
		const match = /^([ABC])\s*[.．、:：|｜·-]?\s*(概念理解|独立推导|解题应用)[\s：:|｜—–-]+(.+?)\s*[|｜]?$/.exec(clean);
		if (!match) continue;
		const axis = match[1] as EvidenceAxis;
		const excerpt = match[3]!.trim();
		if (evidenceAxes[axis] !== match[2] || !excerpt || (!heading && !/尚未|待测|未测|未考|待验证|未验证|未作答|未提交|仅有思路|独立完成|提示后|已验证|有误|作答|答对|答错|得分|完成了|未完成|H[1-4]/.test(excerpt))) continue;
		rows.push({ axis, text: excerpt, target });
	}
	return heading || new Set(rows.map(r => r.axis)).size >= 2 ? rows : [];
}

export function evidenceAnswers(messages: readonly LhMessage[], index: LearningIndex) {
	const result = new Map<string, EvidenceAnswer>();
	const seen = new Set<string>(), repeated = new Set<string>();
	for (const m of messages) {
		if (seen.has(m.id)) repeated.add(m.id);
		seen.add(m.id);
	}
	const calls = new Map<string, { key: string; tool: string; predict: boolean }>();
	for (const m of messages) {
		if (m.role === "user" || m.role === "assistant") calls.clear();
		if (!m.id || repeated.has(m.id)) continue;
		if (m.role === "user") {
			const content = m.content;
			const text = (typeof content === "string" ? content : content.filter(b => b.type === "text").map(b => b.text).join("\n")).trim();
			const images = typeof content === "string" ? [] : content.filter(b => b.type === "image" && b.data);
			if (!text && !images.length) continue;
			result.set(m.id, { id: m.id, key: "user:" + m.id, text, images: images.length, selectable: true,
				signature: () => passageSignature(JSON.stringify([text, images.map(img => img.type === "image" && passageSignature(img.data))])) });
		} else if (m.role === "assistant" && m.stopReason !== "error" && m.stopReason !== "aborted") {
			const ids = new Set<string>();
			for (const [i, b] of m.content.entries()) {
				if (b.type !== "toolCall" || !b.id) continue;
				if (ids.has(b.id)) { calls.delete(b.id); continue; }
				ids.add(b.id);
				if ((b.name !== "quiz" && b.name !== "explain") || readPluginQuestionMessageAnnotation(m, i).status !== "absent") continue;
				calls.set(b.id, { key: answerReadingKey(m.id, b.id), tool: b.name, predict: b.arguments?.type === "predict" });
			}
		} else if (m.role === "toolResult") {
			const call = calls.get(m.toolCallId);
			if (call && !m.isError && m.details == null) continue;
			calls.delete(m.toolCallId);
			if (!call || m.isError || call.tool !== m.toolName || m.lhQuestionOccurrence) continue;
			const a = m.details as unknown as QuestionAnswerData;
			if (!a || a.kind !== call.tool || a.dismissed || typeof a.questionText !== "string" || !a.questionText.trim()
				|| typeof a.dontKnow !== "boolean" || !Array.isArray(a.answers) || typeof a.answeredAt !== "string") continue;
			const labels = a.answers.map(item => typeof item?.label === "string" ? item.label : "").filter(Boolean);
			const text = [labels.join("、"), a.text, a.thinking ?? a.note].filter(v => typeof v === "string" && v.trim()).join("\n");
			const images = [a.images?.answer, a.images?.thinking].reduce((count, items) => count + (Array.isArray(items) ? items.length : 0), 0);
			if (!text && !images && !a.dontKnow) continue;
			const predict = call.predict || a.questionType === "predict";
			const outcome = a.dontKnow ? "选择了不知道" : predict ? "预测作答" : a.kind === "quiz" && typeof a.correct === "boolean"
				? (a.correct ? "选择正确" : "选择有误") : "已作答";
			result.set(m.id, { id: m.id, key: call.key, text, images, question: a.questionText, result: outcome,
				selectable: !a.dontKnow && !predict, lessonId: index.checks.get(call.key),
				signature: () => passageSignature(JSON.stringify([call.key, a.questionText, text, a.images?.answer, a.images?.thinking])) });
		}
	}
	return result;
}

export function learningEvidence(messages: readonly LhMessage[], index: LearningIndex, outline: LearningOutline) {
	const answers = evidenceAnswers(messages, index);
	const feedback = new Map<string, FeedbackLine[]>(), checks = new Map<string, EvidenceAnswer[]>();
	const sectionNumbers = new Map<string, string>();
	for (const row of index.rows) {
		const number = /^\d+\.\d+/.exec(row.title)?.[0];
		if (number) for (const link of row.links) sectionNumbers.set(link.id, number);
	}
	for (const p of index.passages.values()) {
		if (!p.lessonId) continue;
		const lines = feedbackLines(p.text, p, sectionNumbers.get(p.lessonId));
		if (lines.length) {
			const items = feedback.get(p.lessonId) ?? [];
			items.push(...lines);
			feedback.set(p.lessonId, items);
		}
	}
	for (const a of answers.values()) if (a.lessonId) {
		const items = checks.get(a.lessonId) ?? [];
		items.push(a);
		checks.set(a.lessonId, items);
	}
	const covered = new Map<string, Set<string>>();
	const sections = outline.rows.filter(row => row.links.some(l => l.kind !== "chapter-plan")).map(row => {
		const valid = row.links.filter(link => resolvePassage(index, link.target));
		const sources = valid.filter(isLecture);
		for (const link of sources) if (link.planId && link.nodeId) {
			const nodes = covered.get(link.planId) ?? new Set<string>();
			nodes.add(link.nodeId);
			covered.set(link.planId, nodes);
		}
		const notes = row.links.flatMap(link => notesFor(link).map(note => {
			const candidate = answers.get(note.answerId);
			const answer = candidate?.selectable && candidate.signature() === note.signature ? candidate : undefined;
			return { note, link, answer };
		}));
		return { row, sources, notes, feedback: valid.flatMap(link => feedback.get(link.id) ?? []),
			checks: valid.flatMap(link => checks.get(link.id) ?? []) };
	});
	const plans = index.plans.map(plan => {
		const previous = index.plans.find(p => p.series === plan.series && p.revision + 1 === plan.revision);
		const nodes = covered.get(plan.id) ?? new Set<string>();
		if (previous) for (const n of plan.inherited) if (covered.get(previous.id)?.has(n)) nodes.add(n);
		covered.set(plan.id, nodes);
		return { plan, gaps: plan.tree.nodes.filter(n => !nodes.has(n.id)) };
	});
	return { sections, plans, answers };
}
