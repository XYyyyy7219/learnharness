import { createMathPlugin } from "@streamdown/math";
import type { Element, Root } from "hast";
import type { Plugin, Transformer } from "unified";

const math = createMathPlugin({ singleDollarTextMath: true });
type KatexOptions = { output?: "html"; errorColor?: string };
type File = Parameters<Transformer<Root>>[1];
type RenderKatex = (this: ThisParameterType<Plugin>, options: KatexOptions) => (tree: Root, file: File) => void;
// @streamdown/math supplies a [rehype-katex, options] tuple. Keep its
// parsing, error recovery and defaults, changing only the output format.
const [renderKatex, options] = math.rehypePlugin as [RenderKatex, KatexOptions];

function hasClass(node: Element, name: string): boolean {
	const classes = node.properties.className;
	return Array.isArray(classes) && classes.includes(name);
}

// Reuse only successful, fully rendered formula trees. No Markdown, DOM,
// handlers or server requests live in the cache. Limit both the number of
// entries and their total size: a single TeX expression can expand a lot.
export class FormulaCache {
	private entries = new Map<string, { node: Element; weight: number }>();
	private weight = 0;

	get(key: string) { return this.entries.get(key)?.node; }

	store(key: string, node: Element) {
		if (this.entries.has(key)) return;
		let weight = 0;
		const count = (element: Element) => {
			if (++weight > 1000) return;
			for (const child of element.children) if (child.type === "element") count(child);
		};
		count(node);
		if (weight > 1000) return;
		while (this.weight + weight > 12000 || this.entries.size >= 512) {
			const oldest = this.entries.keys().next().value!;
			this.weight -= this.entries.get(oldest)!.weight;
			this.entries.delete(oldest);
		}
		this.entries.set(key, { node, weight });
		this.weight += weight;
	}
}

function htmlWithSource(cache?: FormulaCache): Plugin<[], Root> {
	return function () {
		const render = renderKatex.call(this, { ...options, output: "html" });
		return (tree, file) => {
			const sources: { parent: Root | Element; index: number; tex: string; key?: string; hit?: Element }[] = [];
			const collect = (parent: Root | Element) => {
				parent.children.forEach((node, index) => {
					if (node.type !== "element") return;
					// Display math is <pre><code class=language-math>; rehype-katex
					// swaps the whole <pre>. Inline math replaces just its own node.
					const token = node.tagName === "pre"
						? node.children.find((child): child is Element => child.type === "element" && child.tagName === "code" && hasClass(child, "language-math"))
						: node;
					if (token && (hasClass(token, "language-math") || hasClass(token, "math-inline") || hasClass(token, "math-display"))) {
						const tex = token.children.map((child) => child.type === "text" ? child.value : "").join("");
						const key = cache && tex.length <= 2048 && token.children.length === 1 && token.children[0]?.type === "text"
							&& (node === token || node.children.length === 1)
							? (node !== token ? "f:" : hasClass(token, "math-display") ? "d:" : "i:") + tex : undefined;
						const hit = key && cache ? cache.get(key) : undefined;
						// Hide hits from rehype-katex's visitor, then restore the same
						// slot before HAST is consumed. Misses use the original pipeline.
						if (hit) parent.children[index] = { type: "text", value: "" };
						sources.push({ parent, index, tex, key, hit });
					} else collect(node);
				});
			};
			collect(tree);
			// rehype-katex replaces each token with a single span in place. Reuse
			// that span rather than keeping a second tree just to recover the TeX.
			render(tree, file);
			for (const { parent, index, tex, key, hit } of sources) {
				if (hit) { parent.children[index] = hit; continue; }
				const result = parent.children[index];
				if (result?.type !== "element") continue;
				const formula = hasClass(result, "katex-display")
					? result.children.find((child): child is Element => child.type === "element" && hasClass(child, "katex"))
					: result;
				if (formula && hasClass(formula, "katex")) {
					formula.properties.dataTex = tex;
					if (key) cache?.store(key, result);
				}
			}
		};
	};
}

export const transcriptMath = { ...math, rehypePlugin: htmlWithSource() };
export const cachedMath = () => ({ ...math, rehypePlugin: htmlWithSource(new FormulaCache()) });
