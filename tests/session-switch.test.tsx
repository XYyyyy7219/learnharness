import React from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { TranscriptPassage, recentTranscripts, transcriptWindow } from "../components/transcript-window";
import { MessageResponse } from "../components/ai-elements/message";
import { capture, readingPositions } from "../components/reading-position";
import { MAX_POSITIONS, readPositions } from "../electron/reading-position-codec.cjs";

test("keep only the three most recently accessed display caches and never reuse a different length", () => {
	const recent = recentTranscripts();
	const a = recent("a"), b = recent("b");
	a.measure("same", 80, 437);
	assert.equal(a.height("same", 80), 437);
	assert.notEqual(a.height("same", 160), 437);
	assert.notEqual(b.height("same", 80), 437);
	recent("c");
	assert.equal(recent("a"), a);
	recent("d");
	assert.notEqual(recent("b"), b);
	assert.equal(recent("a"), a);
});

test("an unvisited passage has a real anchor, the active turn renders immediately", () => {
	const view = transcriptWindow("one", { current: null });
	const passage = (defer: boolean) => renderToStaticMarkup(<TranscriptPassage view={view}
		readingKey="m-t0" sourceId="m" anchor="message-m" defer={defer} streaming={false} text={"before $x$ after"} />);
	const html = passage(true);
	assert.match(html, /data-reading-key="m-t0"/);
	assert.match(html, /id="message-m"/);
	assert.match(html, /data-pending-passage/);
	assert.doesNotMatch(html, /class="katex"/);
	assert.match(passage(false), /data-tex="x"/);
});

test("formula reuse preserves display and inline math, source, error recovery and changed text", () => {
	const { plugins } = recentTranscripts()("a");
	const render = (text: string, warm = true) => renderToStaticMarkup(warm
		? <MessageResponse plugins={plugins}>{text}</MessageResponse>
		: <MessageResponse>{text}</MessageResponse>);
	for (const text of ["$x^2$","$$\nx^2\n$$","$y^3$ and $x^2$","$\\invalid{abc}$", "| A |\n|---|\n| $x^2$ |"]) {
		const plain = render(text, false);
		assert.equal(render(text), plain);
		assert.equal(render(text), plain);
	}
});

test("reading capture records the top passage plus a signed offset", () => {
	const { document } = parseHTML('<main><div data-reading-key="a"></div><div data-reading-key="b"></div></main>');
	const main = document.querySelector("main")!;
	for (const [i, node] of [main, ...main.children].entries()) {
		node.getBoundingClientRect = () => ({ top: [50,-500,-31][i], bottom: [450,-35,185][i], left: 0, width: 500 } as DOMRect);
	}
	assert.deepEqual(capture(main), { key:"b", offset:-81 });
});

test("reading memory is bounded, keyed by session and safe with unavailable storage", () => {
	const doc = { defaultView: { get localStorage() { throw Error("unavailable"); } } } as unknown as Document;
	const memory = readingPositions(doc);
	for (let i = 0; i <= MAX_POSITIONS; i++) memory.save("id" + i, { key: "m-t0", offset: i });
	assert.equal(memory.get("id0"), undefined);
	assert.equal(readingPositions(doc).get("id1")?.offset, 1);
	memory.save("id1");
	assert.equal(memory.get("id1"), undefined);
	for (const raw of ["{", '{"version":2,"positions":[]}', '{"version":1,"positions":[["a","b",1e8]]}',
		'{"version":1,"positions":[["a","b",0],["a","m",0]]}']) assert.equal(readPositions(raw), undefined);
});
