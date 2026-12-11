import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setImmediate as nextTick } from "node:timers/promises";
import backend from "../src/backend.cjs";
import { createRangeTransport, identifyFile, readFirstChunk } from "../src/file-source.js";
import { activate } from "../dist/main.js";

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
