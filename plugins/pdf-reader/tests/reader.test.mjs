import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setImmediate as nextTick } from "node:timers/promises";
import backend from "../src/backend.cjs";
import { createRangeTransport, identifyFile, readFirstChunk } from "../src/file-source.js";
import { activate } from "../dist/main.js";
import { cropGeometry, relativeBox } from "../src/regions.js";

test("an older host gets an actionable compatibility dialog", () => {
  let action, dialog;
  const signal = new AbortController().signal;
  activate({
    signal, ui: { openDialog: props => { dialog = props; } },
    call: async () => null,
    registerAction: definition => { action = definition; return () => {}; },
    placeAction: () => () => {},
    cleanup() {},
  });
  action.run({ surface: "session", surfaceTarget: {} });
  assert.match(dialog.title, /需要会话侧栏/);
});

test("document identity is content-based and distinguishes same-name files", async () => {
  const first = new File(["first document"], "教材.pdf");
  const renamed = new File(["first document"], "改名.pdf");
  const second = new File(["other document"], "教材.pdf");
  const id = file => readFirstChunk(file).then(chunk => identifyFile(file, null, chunk));
  assert.equal(await id(first), await id(renamed));
  assert.notEqual(await id(first), await id(second));
});

test("range transport serves requested byte spans and stops delivering on abort", async () => {
  const outcomes = [];
  const pdf = { PDFDataRangeTransport: class { onDataRange(begin, bytes) { outcomes.push([begin, [...bytes]]); } } };
  const file = new File([Uint8Array.from([1, 2, 3, 4, 5, 6])], "测试.pdf");
  const range = createRangeTransport(pdf, file, new Uint8Array(), assert.fail);
  range.requestDataRange(2, 5);
  await nextTick();
  assert.deepEqual(outcomes, [[2, [3, 4, 5]]]);
  range.requestDataRange(0, 1);
  range.abort();
  await nextTick();
  assert.equal(outcomes.length, 1);
});

test("backend saves independent session/file positions and remembers panel width across activation", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "pdf-reader-"));
  function activate() {
    const api = new Map();
    backend.activate({ dataDirectory: directory, handle: (name, callback) => api.set(name, callback) });
    return (name, input) => api.get(name)(input);
  }
  try {
    let call = activate();
    const a = "a".repeat(64), b = "b".repeat(64);
    call("save", { session: "one", file: a, name: "教材.pdf", page: 19, scale: "page-fit" });
    call("save", { session: "one", file: b, name: "教材.pdf", page: 32, scale: 1.4 });
    call("save", { session: "two", file: a, name: "教材.pdf", page: 46, scale: "page-width" });
    call("setWidth", { width: 0.619 });
    call = activate();
    assert.equal(call("position", { session: "one", file: a }).page, 19);
    assert.equal(call("position", { session: "one", file: b }).page, 32);
    assert.equal(call("position", { session: "one" }).file, b);
    assert.equal(call("position", { session: "two", file: a }).page, 46);
    assert.equal(call("preferences").width, 0.619);
    assert.throws(() => call("position", { session: "one", file: "../settings.json" }), /无效教材/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("PDF citation requires its own reliable file id and physical page", async () => {
  const { parseCitation, citationLabel, exportExcerpt } = await import("../src/citations.js");
  const file = "e".repeat(64);
  const cite = parseCitation(JSON.stringify({ file, page: 26, printed: "14", name: "教材.pdf", quote: "可核对的文字" }));
  assert.equal(citationLabel(cite), "PDF 第 26 页（印刷页 14）");
  assert.equal(parseCitation('{"file":"教材.pdf","page":26}'), null);
  assert.equal(parseCitation(JSON.stringify({ file, page: 0 })), null);
  assert.doesNotMatch(exportExcerpt(cite, "编辑过的摘录", false), /pdf-reader-cite/);
  assert.match(exportExcerpt(cite, "编辑过的摘录", true), /编辑过的摘录/);
});

test("page rectangles clamp reverse drags and are independent of zoom and panel position", () => {
  const a = { left: 200, top: -100, width: 400, height: 800 };
  const b = { left: 0, top: 0, width: 800, height: 1600 };
  const region = relativeBox(a, 500, 300, 300, 100);
  assert.deepEqual(region, [0.25, 0.25, 0.75, 0.5]);
  assert.deepEqual(region, relativeBox(b, 200, 400, 600, 800));
  assert.deepEqual(relativeBox(a, -400, -500, 990, 999), [0, 0, 1, 1]);
  assert.equal(relativeBox(a, 200, 100, 200, 201), undefined);
  assert.equal(relativeBox(a, 650, 100, 690, 220), undefined);
  assert.deepEqual(cropGeometry(400, 800, region), { width: 600, height: 600, scale: 3, dx: -300, dy: -600 });
  const large = cropGeometry(20000, 10000, [0, 0, 1, 1]);
  assert(large.width <= 2400 && large.height <= 2400 && large.width * large.height <= 3010000);
});

test("marks persist per session and document, retain repeated annotations and validate edits", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "pdf-reader-v2-"));
  const api = new Map();
  const restart = () => backend.activate({ dataDirectory: directory, handle: (name, callback) => api.set(name, callback) });
  const source = { session: "lesson", file: "c".repeat(64) };
  const mark = { page: 401, rects: [[0, 0.1, 0.7, 1]], note: "复习", quote: "惯性系" };
  const call = (action, input = {}) => api.get("marks")({ ...source, action, ...input });
  try {
    restart();
    const [{ id }] = call("add", mark);
    assert.notEqual(call("add", mark)[1].id, id);
    assert.deepEqual(call("list", { session: "other" }), []);
    assert.deepEqual(call("list", { file: "d".repeat(64) }), []);
    assert.equal(call("edit", { id, note: "修改" })[0].quote, mark.quote);
    restart();
    assert.equal(call("list")[0].note, "修改");
    assert.throws(() => call("edit", { id, note: "x".repeat(2001) }));
    for (const rects of [[], [[0, 0, 0, 1]], [[0, 0, 1, 2]], [[0, 0, NaN, 1]]]) {
      assert.throws(() => call("add", { ...mark, rects }));
    }
    assert.throws(() => call("delete", { id, session: "other" }));
    assert.equal(call("delete", { id }).length, 1);
    const position = { ...source, name: "同名.pdf", page: 401, layout: "spread", point: [15.5, 603.75], anchorPage: 400, scale: 1.25, offset: -9 };
    api.get("save")(position);
    restart();
    assert.deepEqual(api.get("position")(source).point, position.point);
    assert.equal(api.get("position")(source).anchorPage, 400);
    assert.equal(api.get("position")(source).offset, -9);
    for (const bad of [{ anchorPage: 0 }, { offset: NaN }, { point: [10] }, { point: [1, Infinity] }, { layout: "wrong" }]) {
      assert.throws(() => api.get("save")({ ...position, ...bad }));
    }
    assert.equal(api.get("position")(source).layout, "spread");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
