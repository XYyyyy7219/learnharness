import { resolvePassage, type LearningOutline, type LearningIndex, type OutlineRow } from "./learning-navigation.ts";
import { sameTextbookPage, textbookPage, textbookPages, type TextbookPage } from "./textbook-pages.ts";
import { evidenceAnswers, validEvidenceNote, type EvidenceNote } from "./learning-evidence.ts";
import type { LhMessage } from "./native-messages.ts";
import { chapterScope, lessonKinds, type LessonKind } from "./navigation-structure.ts";

export type OutlineEdit =
	| { type: "persist" | "undo"; id?: never }
	| { type: "link"; id: string; linkId: string; title: string; kind: LessonKind; hidden?: boolean; preferred?: boolean }
	| { type: "arrange"; id?: never; links: string[]; into: string; before?: string; split?: string }
	| { type: "chapter"; id: string; into: string; after?: boolean }
	| { type: "chronological"; id: string }
	| { type: "place"; id: string; into: string; after?: boolean }
	| { type: "record-evidence" | "remove-evidence"; id: string; linkId: string; note: EvidenceNote }
	| { type: "attach-page" | "detach-page"; id: string; linkId: string; page: TextbookPage; partId: string; signature: string }
	| { type: "move"; id: string; by: -1 | 1 }
	| { type: "merge"; id: string; into: string }
	| { type: "save"; id?: string; chapter: string; title: string; linkId?: string; partId?: string; signature?: string; planId?: string; nodeId?: string; detachNode?: boolean; kind?: LessonKind };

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
			...l, edited: true, title: edit.title.trim(), kind: edit.kind, hidden: edit.hidden ?? l.hidden,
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
		if (!target || target.links.every(l => l.kind === "chapter-plan") || !Array.isArray(edit.links) || !edit.links.length) return;
		const ids = new Set(edit.links);
		const moved = rows.flatMap(r => r.links.filter(l => ids.has(l.id)));
		if (moved.length !== edit.links.length || moved.some(l => l.kind === "chapter-plan")) return;
		const rest = target.links.filter(l => !ids.has(l.id));
		const at = edit.before === undefined ? rest.length : rest.findIndex(l => l.id === edit.before);
		if (at < 0) return;
		if (edit.split !== undefined) {
			if (typeof edit.split !== "string" || !edit.split.trim() || edit.split.length > 300 || !rest.length) return;
			rows.splice(rows.indexOf(target) + 1, 0, { id: newId, title: edit.split.trim(), chapter: target.chapter, series: target.series, book: target.book, edition: target.edition, edited: true, links: moved });
		} else rest.splice(at, 0, ...moved);
		for (let j = rows.length - 1; j >= 0; j--) {
			const source = rows[j]!;
			if (source.id === newId) continue;
			const kept = source === target ? rest : source.links.filter(l => !ids.has(l.id));
			if (!kept.length) rows.splice(j, 1);
			else if (source === target || kept.length !== source.links.length) rows[j] = { ...source, edited: true, links: kept, preferredPlan: kept.some(l => l.id === source.preferredPlan) ? source.preferredPlan : undefined };
		}
	} else if (edit.type === "place" || edit.type === "chapter") {
		const target = rows.find(r => r.id === edit.into);
		if (!row || !target || row === target) return;
		if (edit.type === "chapter") {
			if (chapterScope(row) === chapterScope(target)) return;
			const moved = rows.filter(r => chapterScope(r) === chapterScope(row));
			const kept = rows.filter(r => chapterScope(r) !== chapterScope(row));
			const keys = kept.map(chapterScope);
			const at = edit.after ? keys.lastIndexOf(chapterScope(target)) + 1 : keys.indexOf(chapterScope(target));
			kept.splice(at, 0, ...moved);
			rows.splice(0, rows.length, ...kept);
		} else {
			if (row.links.some(l => l.kind === "chapter-plan")) return;
			rows.splice(i, 1);
			rows.splice(rows.indexOf(target) + (edit.after ? 1 : 0), 0, { ...row, edited: true, chapter: target.chapter, series: target.series, book: target.book, edition: target.edition });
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
		if (row.links.every(l => l.kind === "chapter-plan")) return;
		const siblings = rows.filter(r => chapterScope(r) === chapterScope(row) && !r.links.every(l => l.kind === "chapter-plan"));
		const other = siblings[siblings.indexOf(row) + edit.by];
		if (!other) return;
		rows[rows.indexOf(other)] = row;
		rows[i] = other;
	} else if (edit.type === "merge") {
		const into = rows.findIndex(r => r.id === edit.into);
		if (!row || into < 0 || i === into) return;
		const parent = rows[into]!;
		if ([row, parent].some(r => r.links.some(l => l.kind === "chapter-plan"))) return;
		rows[into] = { ...parent, edited: true, links: [...parent.links, ...row.links] };
		rows.splice(i, 1);
	} else if (edit.type === "save") {
		if (typeof edit.chapter !== "string" || typeof edit.title !== "string") return;
		const chapter = edit.chapter.trim(), title = edit.title.trim();
		if (!chapter || !title || chapter.length > 160 || title.length > 300) return;
		const passage = edit.partId && index.passages.get(edit.partId);
		if (edit.partId && (!passage || passage.signature !== edit.signature)) return;
		const target = passage ? { messageId: passage.messageId, partId: passage.partId, signature: passage.signature } : undefined;
		const chosen = index.plans.find(p => p.id === edit.planId);
		const rebind = edit.planId !== undefined || edit.nodeId !== undefined;
		if (rebind && (edit.detachNode || !chosen?.tree.nodes.some(n => n.id === edit.nodeId))) return;
		if (edit.detachNode !== undefined && typeof edit.detachNode !== "boolean") return;
		const binding = rebind ? {planId: edit.planId, nodeId: edit.nodeId} :
			edit.detachNode ? {planId: undefined, nodeId: undefined} : {};
		if (edit.id === undefined) {
			if (!target) return;
			if (edit.kind !== undefined && !lessonKinds.includes(edit.kind)) return;
			const link: OutlineRow["links"][number] = { id: newId, edited: true, order: [...index.passages.keys()].indexOf(target.partId), target, title, kind: edit.kind ?? "lesson" };
			Object.assign(link, binding);
			const scope = chosen ?? rows.find(r => r.chapter === chapter &&
				rows.every(s => s.chapter !== chapter || s.series === r.series));
			rows.push({ id: newId, chapter, title, links: [link], edited: true, ...(scope?.series && {series:scope.series}),
				...(scope?.book && {book:scope.book}), ...(scope?.edition && {edition:scope.edition}) });
		} else {
			const repair = target !== undefined || rebind || edit.detachNode;
			if (!row || (repair && !row.links.some(link => link.id === edit.linkId))) return;
			const peers = chapter === row.chapter ? [] : rows.filter(r => r.chapter === chapter);
			const scope = peers[0] && peers.every(r => r.series === peers[0]!.series) ? peers[0] : undefined;
			rows[i] = { ...row, edited: true, chapter, title,
				...(scope && {series:scope.series, book:scope.book, edition:scope.edition}),
				links: row.links.map(link => repair && link.id === edit.linkId ?
					{ ...link, ...binding, edited: true, target: target ?? link.target } : link) };
		}
	} else return;
	return { ...outline, revision: outline.revision + 1, rows };
}
