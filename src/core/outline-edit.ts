import { resolvePassage, type LearningOutline, type LearningIndex, type OutlineRow } from "./learning-navigation.ts";
import { sameTextbookPage, textbookPage, textbookPages, type TextbookPage } from "./textbook-pages.ts";
import { evidenceAnswers, validEvidenceNote, type EvidenceNote } from "./learning-evidence.ts";
import type { LhMessage } from "./native-messages.ts";

export type OutlineEdit =
	| { type: "record-evidence" | "remove-evidence"; id: string; linkId: string; note: EvidenceNote }
	| { type: "attach-page" | "detach-page"; id: string; linkId: string; page: TextbookPage; partId: string; signature: string }
	| { type: "move"; id: string; by: -1 | 1 }
	| { type: "merge"; id: string; into: string }
	| { type: "save"; id?: string; chapter: string; title: string; linkId?: string; partId?: string; signature?: string; planId?: string; nodeId?: string };

// A narrow command, never a replacement ChatRecord or client-supplied transcript.
export function editOutline(outline: LearningOutline, index: LearningIndex, edit: OutlineEdit, newId: string, messages?: readonly LhMessage[]): LearningOutline | undefined {
	const rows = outline.rows.slice();
	const i = rows.findIndex(r => r.id === edit.id);
	const row = rows[i];
	if (edit.type === "record-evidence" || edit.type === "remove-evidence") {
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
			const link: OutlineRow["links"][number] = { id: newId, target };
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
	return { version: 1, revision: outline.revision + 1, rows };
}
