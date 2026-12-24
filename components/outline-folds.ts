import { uiPreference } from "./ui-preferences";
import { chapterScope, type OutlineRow } from "@/src/core";

type Entry = {pinned?: boolean; id: string; current: string | null; closed: string[]};
function read(doc: Document): Entry[] {
	const raw = uiPreference(doc,"lh:outline-folds").read();
	if (!raw) return [];
	if (typeof raw !== "string") throw Error("Unreadable folds");
	const saved = JSON.parse(raw);
	if (saved?.version !== 1 || !Array.isArray(saved.chats)) throw Error("Unknown folds");
	return saved.chats;
}

export function initialFolds(doc: Document, id: string, rows: OutlineRow[], current?: string) {
	try {
		const entry = read(doc).find(e => e.id === id);
		const legacy = "learnharness:outline:folds:" + id;
		const prior = entry?.closed ?? JSON.parse(doc.defaultView?.localStorage.getItem(legacy) ?? "[]");
		const folds = new Set<string>(Array.isArray(prior) ? prior.filter(v => typeof v === "string") : []);
		if (current && entry?.current !== current) {
			const row = rows.find(r => r.links.some(l => l.id === current));
			if (row) {
				folds.delete("c:"+chapterScope(row));
				folds.delete("c:"+row.chapter);
				folds.delete(row.id);
			}
		}
		return folds;
	} catch { return new Set<string>(); }
}

export function directoryPinned(doc: Document, id: string) {
	try { return read(doc).find(entry => entry.id === id)?.pinned === true; } catch { return false; }
}

export function rememberPin(doc: Document, id: string, pinned: boolean) {
	try {
		const prior = read(doc).find(entry => entry.id === id);
		saveFolds(doc, id, new Set(prior?.closed), prior?.current ?? undefined, pinned);
	} catch { /* damaged preferences are read-only */ }
}

// Read the host's latest snapshot before editing this chat. Never persist chat
// content. Older desktop builds ignore this isolated, bounded preference file.
export function saveFolds(doc: Document, id: string, folded: Set<string>, current?: string, pinned = directoryPinned(doc,id)) {
	try {
		const next = { id, ...(pinned && { pinned }), current: current ?? null, closed: [...folded].slice(-2000) };
		const chats = [next,...read(doc).filter(e=>e.id!==id)].slice(0,128);
		const encoded = () => JSON.stringify({version:1,chats});
		while (chats.length > 1 && encoded().length > 220000) chats.pop();
		void Promise.resolve(uiPreference(doc,"lh:outline-folds").write(encoded())).catch(()=>{});
	} catch { /* A damaged host cache must not block directory navigation. */ }
}
