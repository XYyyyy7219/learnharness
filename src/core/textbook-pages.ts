import type { LessonLink } from "./learning-navigation.ts";

/** Page identity is scoped to a content identifier, never the displayed name or printed number. */
export interface TextbookPage { file: string; page: number; name?: string }

export function textbookPage(value: unknown): TextbookPage | undefined {
	const p = value as TextbookPage | undefined;
	if (!p || typeof p.file !== "string" || !/^[0-9a-f]{64}$/.test(p.file)
		|| !Number.isSafeInteger(p.page) || p.page < 1 || p.page > 1000000) return;
	if (p.name !== undefined && (typeof p.name !== "string" || !p.name.trim() || p.name.length > 255 || /[\\/\u0000-\u001f]/.test(p.name))) return;
	return { file: p.file, page: p.page, ...(p.name ? { name: p.name } : {}) };
}

export const sameTextbookPage = (a: TextbookPage, b: TextbookPage) => a.file === b.file && a.page === b.page;

// Read only explicit, standalone citation fences in this exact teaching passage.
// A containing Markdown example, ordinary numbers, and adjacent turns carry no evidence.
function citedPages(text: string): TextbookPage[] {
	if (!text.includes("pdf-reader-cite")) return [];
	const pages: TextbookPage[] = [];
	let fence = "", start = -1;
	const lines = text.split(/\r?\n/);
	for (const [i, line] of lines.entries()) {
		const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
		if (!match) continue;
		const marker = match[1]!, info = match[2]!.trim();
		if (!fence) {
			fence = marker;
			start = info === "pdf-reader-cite" ? i + 1 : -1;
		} else if (marker.startsWith(fence) && !info) {
			if (start >= 0) {
				const source = lines.slice(start, i).join("\n");
				try {
					const data = source.length <= 7024 && JSON.parse(source);
					const page = textbookPage(data);
					if (page && (data.quote === undefined || (typeof data.quote === "string" && data.quote.length <= 6000))
						&& (data.printed === undefined || (typeof data.printed === "string" && data.printed.length <= 80))) pages.push(page);
				} catch { /* Incomplete or invalid citations never create a destination. */ }
			}
			fence = "";
		}
	}
	return pages;
}

export function textbookPages(link: LessonLink, text?: string): TextbookPage[] {
	// An explicit empty array is a deliberate removal. A corrupt optional field
	// affects this link alone, never the rest of the outline.
	const source = link.pages === undefined ? citedPages(text ?? "") : Array.isArray(link.pages) ? link.pages : [];
	const unique = new Map<string, TextbookPage>();
	for (const raw of source) {
		const p = textbookPage(raw);
		if (p) unique.set(p.file + ":" + p.page, p);
	}
	return [...unique.values()];
}
