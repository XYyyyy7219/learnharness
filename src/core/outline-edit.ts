import { resolvePassage, type LearningOutline, type LearningIndex, type OutlineRow } from "./learning-navigation.ts";
import { sameTextbookPage, textbookPage, textbookPages, type TextbookPage } from "./textbook-pages.ts";
import { evidenceAnswers, validEvidenceNote, type EvidenceNote } from "./learning-evidence.ts";
import type { LhMessage } from "./native-messages.ts";
import { lessonKinds, type LessonKind } from "./navigation-structure.ts";

export type OutlineEdit =
	| { type: "persist" | "undo"; id?: never }
	| { type: "link"; id: string; linkId: string; title: string; kind: LessonKind; hidden?: boolean; preferred?: boolean }
	| { type: "arrange"; id?: never; links: string[]; into: string; before?: string; split?: string }
	| { type: "chapter"; id: string; into: string }
	| { type: "chronological"; id: string }
	| { type: "place"; id: string; into: string }
	| { type: "record-evidence" | "remove-evidence"; id: string; linkId: string; note: EvidenceNote }
	| { type: "attach-page" | "detach-page"; id: string; linkId: string; page: TextbookPage; partId: string; signature: string }
	| { type: "move"; id: string; by: -1 | 1 }
	| { type: "merge"; id: string; into: string }
	| { type: "save"; id?: string; chapter: string; title: string; linkId?: string; partId?: string; signature?: string; planId?: string; nodeId?: string; kind?: LessonKind };

// A narrow command, never a replacement ChatRecord or client-supplied transcript.
export function editOutline(outline: LearningOutline, index: LearningIndex, edit: OutlineEdit, newId: string, messages?: readonly LhMessage[]): LearningOutline | undefined {
	const rows = outline.rows.slice();
	const i = rows.findIndex(r => r.id === edit.id);
	const row = rows[i];
	if (edit.type === "persist") {
		return { ...outline, revision: outline.revision + 1 };
	} else if (edit.type === "link") {
		const link = row?.links.find(l => l.id === edit.linkId);
		if (!row || !link || typeof edit.title !== "string" || !edit.title.trim() || edit.title.length > 300 ||
			!lessonKinds.includes(edit.kind) || (edit.hidden !== undefined && typeof edit.hidden !== "boolean")) return;
		const preferredPlan = edit.preferred && edit.kind === "section-plan" && !edit.hidden ? link.id :
			row.preferredPlan === link.id && (edit.kind !== "section-plan" || edit.hidden) ? undefined : row.preferredPlan;
		rows[i] = { ...row, preferredPlan, links: row.links.map(l => l !== link ? l : {
			...l, title: edit.title.trim(), kind: edit.kind, hidden: edit.hidden ?? l.hidden,
			overview: edit.kind === l.kind ? l.overview : undefined,
		}) };
	} else if (edit.type === "chronological") {
		if (!row || row.links.length < 2) return;
		const order = new Map([...index.passages.keys()].map((part, n) => [part, n]));
		const position = (l: OutlineRow["links"][number]) =>
			resolvePassage(index, l.target) ? order.get(l.target.partId)! : Infinity;
		rows[i] = { ...row, links: row.links.slice().sort((a, b) => position(a) - position(b)) };
	} else if (edit.type === "arrange") {
		const target = rows.find(r => r.id === edit.into);
		if (!target || !Array.isArray(edit.links) || !edit.links.length) return;
		const ids = new Set(edit.links);
		const moved = rows.flatMap(r => r.links.filter(l => ids.has(l.id)));
		if (moved.length !== edit.links.length || moved.some(l => l.kind === "chapter-plan")) return;
		const rest = target.links.filter(l => !ids.has(l.id));
		const at = edit.before === undefined ? rest.length : rest.findIndex(l => l.id === edit.before);
		if (at < 0) return;
		if (edit.split !== undefined) {
			if (typeof edit.split !== "string" || !edit.split.trim() || edit.split.length > 300 || !rest.length) return;
			rows.splice(rows.indexOf(target) + 1, 0, { id: newId, title: edit.split.trim(), chapter: target.chapter, links: moved });
		} else rest.splice(at, 0, ...moved);
		for (let j = rows.length - 1; j >= 0; j--) {
			const source = rows[j]!;
			if (source.id === newId) continue;
			const kept = source === target ? rest : source.links.filter(l => !ids.has(l.id));
			if (!kept.length) rows.splice(j, 1);
			else rows[j] = { ...source, links: kept, preferredPlan: kept.some(l => l.id === source.preferredPlan) ? source.preferredPlan : undefined };
		}
	} else if (edit.type === "place" || edit.type === "chapter") {
		const target = rows.find(r => r.id === edit.into);
		if (!row || !target || row === target) return;
		if (edit.type === "chapter") {
			if (row.chapter === target.chapter) return;
			const moved = rows.filter(r => r.chapter === row.chapter);
			const kept = rows.filter(r => r.chapter !== row.chapter);
			kept.splice(kept.findIndex(r => r.chapter === target.chapter), 0, ...moved);
			rows.splice(0, rows.length, ...kept);
		} else {
			rows.splice(i, 1);
			rows.splice(rows.indexOf(target), 0, { ...row, chapter: target.chapter });
		}
	} else if (edit.type === "record-evidence" || edit.type === "remove-evidence") {
		const link = row?.links.find(item => item.id === edit.linkId);
		if (!link || !row || !validEvidenceNote(edit.note) || (link.evidence !== undefined &&
			(!Array.isArray(link.evidence) || !link.evidence.every(validEvidenceNote)))) return;
		const { axis, answerId, signature, support } = edit.note;
		const evidence = link.evidence?.slice() ?? [];
		const at = evidence.findIndex(n => n.answerId === answerId && n.axis === axis);
		if (edit.type === "remove-evidence") {
			if (at < 0 || evidence[at]!.signature !== signature) return;
			evidence.splice(at, 1);
		} else {
			if (!messages || !resolvePassage(index, link.target)) return;
			const answer = evidenceAnswers(messages, index).get(answerId);
			if (!answer?.selectable || answer.signature() !== signature) return;
			evidence[at < 0 ? evidence.length : at] = { axis, answerId, signature, support };
		}
		rows[i] = { ...row, links: row.links.map(item => item === link ? { ...item, evidence } : item) };
	} else if (edit.type === "attach-page" || edit.type === "detach-page") {
		const link = row?.links.find(item => item.id === edit.linkId);
		const page = textbookPage(edit.page);
		if (!row || !link || !page || edit.partId !== link.target.partId || edit.signature !== link.target.signature) return;
		const passage = resolvePassage(index, link.target);
		const pages = textbookPages(link, passage?.text);
		const found = pages.findIndex(item => sameTextbookPage(item, page));
		if (edit.type === "attach-page") {
			if (!passage || found >= 0) return;
			pages.push(page);
		} else {
			if (found < 0) return;
			pages.splice(found, 1);
		}
		rows[i] = { ...row, links: row.links.map(item => item === link ? { ...item, pages } : item) };
	} else if (edit.type === "move") {
		if (!row || ![1, -1].includes(edit.by)) return;
		const siblings = rows.filter(r => r.chapter === row.chapter);
		const other = siblings[siblings.indexOf(row) + edit.by];
		if (!other) return;
		rows[rows.indexOf(other)] = row;
		rows[i] = other;
	} else if (edit.type === "merge") {
		const into = rows.findIndex(r => r.id === edit.into);
		if (!row || into < 0 || i === into) return;
		const parent = rows[into]!;
		rows[into] = { ...parent, links: [...parent.links, ...row.links] };
		rows.splice(i, 1);
	} else if (edit.type === "save") {
		if (typeof edit.chapter !== "string" || typeof edit.title !== "string") return;
		const chapter = edit.chapter.trim(), title = edit.title.trim();
		if (!chapter || !title || chapter.length > 160 || title.length > 300) return;
		const passage = edit.partId && index.passages.get(edit.partId);
		if (edit.partId && (!passage || passage.signature !== edit.signature)) return;
		const target = passage ? { messageId: passage.messageId, partId: passage.partId, signature: passage.signature } : undefined;
		if (edit.id === undefined) {
			if (!target) return;
			if (edit.kind !== undefined && !lessonKinds.includes(edit.kind)) return;
			const link: OutlineRow["links"][number] = { id: newId, target, title, kind: edit.kind ?? "lesson" };
			if (edit.planId || edit.nodeId) {
				const plan = index.plans.find(p => p.id === edit.planId);
				if (!plan || !plan.tree.nodes.some(n => n.id === edit.nodeId)) return;
				link.planId = plan.id;
				link.nodeId = edit.nodeId;
			}
			rows.push({ id: newId, chapter, title, links: [link] });
		} else {
			if (!row || (target && !row.links.some(link => link.id === edit.linkId))) return;
			rows[i] = { ...row, chapter, title, links: row.links.map(link =>
				target && link.id === edit.linkId ? { ...link, target } : link) };
		}
	} else return;
	return { ...outline, revision: outline.revision + 1, rows };
}
