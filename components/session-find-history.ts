import katex from "katex";
import { fromMarkdown } from "mdast-util-from-markdown";
import { mathFromMarkdown } from "mdast-util-math";
import { math } from "micromark-extension-math";
import type { Nodes } from "mdast";
import { transformMathDelimiters } from "@/src/core";

// Never put a second copy of the transcript in DOM attributes or retain a
// session after navigation. Candidates only: scrolling always uses a live Range.
type PendingText = { text: string; learner: boolean; runs?: string[] };
export const pendingText = new WeakMap<Element, PendingText>();

export function historyMatcher(query: string) {
	const mustContain = query.match(/\p{Script=Han}/u)?.[0];
	const hanOnly = /^\p{Script=Han}+$/u.test(query);
	const literal = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
	const mathText = new Map<string, string>();
	const formula = (tex: string) => {
		const cached = mathText.get(tex);
		if (cached !== undefined) return cached;
		// Match visible symbols, not TeX commands. This string is never inserted as HTML.
		const value = katex.renderToString(tex, { throwOnError: false, output: "html" })
			.replace(/<[^>]*>/g, "").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
		if (mathText.size < 512) mathText.set(tex, value);
		return value;
	};
	function project(text: string) {
		const runs: string[] = [];
		let line = "";
		function flush() {
			if (line) runs.push(line.trim());
			line = "";
		}
		function visit(node: Nodes) {
			switch (node.type) {
				case "text": line += node.value.replace(/[ \t]+/g, " "); return;
				case "inlineCode": line += node.value; return;
				case "inlineMath": line += formula(node.value); return;
				case "math": flush(); runs.push(formula(node.value)); return;
				case "code": flush(); runs.push(node.value); return;
				case "break": flush(); return;
				case "definition": case "html": case "image": case "imageReference": return;
			}
			if ("children" in node) {
				const block = node.type !== "emphasis" && node.type !== "strong" && node.type !== "link"
					&& node.type !== "linkReference" && node.type !== "delete";
				if (block) flush();
				for (const child of node.children) visit(child);
				if (block) flush();
			}
		}
		try {
			visit(fromMarkdown(transformMathDelimiters(text), {
				extensions: [math({ singleDollarTextMath: true })], mdastExtensions: [mathFromMarkdown()],
			}));
			return runs;
		} catch { return [text]; }
	}
	const count = (row: PendingText) => {
		if (!query) return 0;
		const { text, learner } = row;
		// Reject the common CJK miss before parsing any Markdown. Numeric
		// character references may decode into a character absent from source.
		if (mustContain && !text.includes(mustContain) && !text.includes("&#") && !(learner && mustContain === "你")) return 0;
		// For prose-only Chinese terms, neither TeX operators nor formatting
		// markers are candidates. Allow simple emphasis across the phrase.
		// Links, entities, literal code and mixed-script queries need the parser.
		const simple = hanOnly && !/[\[\]<>&\x60~]|\\(?:text|operatorname)\s*\{/.test(text);
		const runs = row.runs ?? (learner ? ["你", text] : simple
			? [text.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/\*([^*\n]+)\*/g, "$1")]
			: (row.runs = project(text)));
		let count = 0;
		for (const run of runs) {
			literal.lastIndex = 0;
			while (literal.test(run)) count++;
		}
		return count;
	};
	return count;
}

// Prime expensive Markdown/math projections in short, cancellable slices.
// No hidden elements are mounted. The final DOM walk still checks visibility.
export function prepareHistory(scope: HTMLElement, query: string, ready: () => void) {
	const rows = scope.querySelectorAll("[data-reading-key][aria-busy=true]");
	const match = historyMatcher(query);
	let cursor = 0, timer = 0;
	const slice = () => {
		const deadline = performance.now() + 8;
		while (cursor < rows.length) {
			const row = pendingText.get(rows[cursor++]!);
			if (row && !row.runs && !row.learner) match(row);
			if (performance.now() >= deadline) {
				timer = window.setTimeout(slice, 0);
				return;
			}
		}
		ready();
	};
	timer = window.setTimeout(slice, 0);
	return () => window.clearTimeout(timer);
}
