import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LhMessage } from "../src/core/native-messages.ts";
import { textbookPages, textbookPage, sameTextbookPage } from "../src/core/textbook-pages.ts";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-outline-"));
process.env.LH_DATA_DIR = scratch;
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const { chatStore } = await import("../src/store/chats.ts");
const { indexLearning, planTargets, accumulateOutline, resolvePassage, validOutline } = await import("../src/core/learning-navigation.ts");

function assistant(id: string, ...content: unknown[]): LhMessage {
	return { role: "assistant", id, content, stopReason: "stop", timestamp: 1 } as LhMessage;
}
const text = (text: string) => ({ type: "text", text });
function tool(id: string, name: string, input: object, details: object) {
	return [assistant(id, { type: "toolCall", name, arguments: input, id: name }),
		{ role: "toolResult", id: "receipt-" + id, toolName: name, toolCallId: name, content: [], details, isError: false, timestamp: 1 } as LhMessage];
}
const plan = (chapter: number) => tool("plan" + chapter, "plan_init", {}, { ok: true, tree: { version: 1, edges: [],
	nodes: [{ id: "a", title: chapter + ".1 基本原理" }, { id: "b", title: chapter + ".2 时空度量" }] } });
const position = (id: string, nodeId: string, ok = true) => tool(id, "lesson_position", { nodeId }, { ok, nodeId });
const ninth = [...plan(9), ...position("start", "a"), assistant("original", text("九章内容")),
	...position("next", "b"), assistant("second", text("九章度量"))];
const tenth = [...plan(10), ...position("again", "a"), assistant("third", text("十章正文"))];

test("store round trip isolates identical plan, tool and node IDs across chapters and rewrites", () => {
	const chat = chatStore.createChat("教材");
	chatStore.saveMessages(chat.id, ninth);
	const messages = [...ninth, ...tenth, assistant("extra", text("无关内容"))];
	chatStore.saveMessages(chat.id, messages);
	const record = chatStore.getChat(chat.id)!;
	assert.deepEqual(record.messages, messages);
	const index = indexLearning(record.messages);
	const outline = record.learningOutline!;
	assert.deepEqual(outline.rows.map(r => r.chapter), ["第九章", "第九章", "第十章"]);
	assert.equal(planTargets(index, outline, index.plans[0]).get("a")?.messageId, "original");
	assert.equal(planTargets(index, outline, index.plans[1]).get("a")?.messageId, "third");
	assert.equal(planTargets(index, outline, index.plans[1]).has("b"), false);
	assert.equal(index.current, outline.rows[2]!.links[0]!.id);
	chatStore.saveMessages(chat.id, [...messages, ...plan(11)]);
	assert.deepEqual(chatStore.getChat(chat.id)!.learningOutline, outline);
	assert.equal(indexLearning([...messages, ...plan(11)]).current, undefined);
});

test("failed, pending, skipped, ambiguous and future positions are not teaching records", () => {
	const user = { role: "user", id: "u", content: "跳过", timestamp: 1 } as LhMessage;
	for (const set of [position("bad", "a", false), position("missing", "no"), position("pending", "a").slice(0, 1), [...position("skip", "b"), user]]) {
		assert.equal(indexLearning([...plan(9), ...set, assistant("reply", text("回答"))]).rows.length, 0);
	}
	assert.equal(indexLearning([...ninth, assistant("original", text("同 ID"))]).rows.length, 1);
});

test("repeated visits, same-message text blocks, visible output tools and old check tags", () => {
	const check = { type: "toolCall", id: "q", name: "quiz", arguments: { type: "check", nodeId: "a" } };
	const index = indexLearning([...ninth, assistant("back", text("过渡"), text("复习"), check)]);
	assert.equal(index.rows.length, 3);
	assert.equal(index.rows[2]!.links[0]!.target.partId, "back-t1");
	const output = assistant("output", { type: "toolCall", id: "send", name: "send_to_user", arguments: { message: "讲解" } });
	assert.equal(indexLearning([...plan(9), ...position("start", "a"), output]).rows[0]!.links[0]!.target.messageId, "output");
});

test("missing and edited passages remain repairable, never rebound by slug or title", () => {
	const chat = chatStore.createChat("旧会话");
	const file = path.join(scratch, "chats", chat.id + ".json");
	const legacy = { ...JSON.parse(fs.readFileSync(file, "utf8")), messages: ninth };
	fs.writeFileSync(file, JSON.stringify(legacy));
	const loaded = chatStore.getChat(chat.id)!;
	const built = accumulateOutline(undefined, indexLearning(loaded.messages));
	assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify(legacy));
	assert.deepEqual(accumulateOutline(built, indexLearning(ninth)), built);
	const target = built.rows[0]!.links[0]!.target;
	const changed = ninth.filter(m => m.id !== "original");
	chatStore.saveMessages(chat.id, changed);
	assert.equal(chatStore.getChat(chat.id)!.learningOutline!.rows.length, 2);
	assert.equal(resolvePassage(indexLearning(changed), target), undefined);
	assert.equal(resolvePassage(indexLearning([assistant("original", text("已修改"))]), target), undefined);
	assert.equal(validOutline({ version: 1, revision: 0, rows: [null] }), false);
});

test("long session does not lose old positions or recompute manual changes", () => {
	const index = indexLearning([...ninth, ...Array.from({ length: 4000 }, (_, i) => assistant("pad" + i, text("内容"))), ...tenth]);
	const edited = accumulateOutline(undefined, indexLearning(ninth));
	edited.rows.reverse();
	edited.rows[0]!.title = "我的小节";
	const next = accumulateOutline(edited, index);
	assert.equal(next.rows[0]!.title, "我的小节");
	assert.equal(next.rows[1]!.links[0]!.target.messageId, "original");
	assert.equal(next.rows.length, 3);
});

test("editing is atomic, scoped and independent of conversation state", async () => {
	const { updateLearningOutline } = await import("../src/store/chats.ts");
	const chat = chatStore.createChat("编辑");
	chatStore.saveMessages(chat.id, ninth);
	const before = chatStore.getChat(chat.id)!;
	const [a, b] = before.learningOutline!.rows;
	const move = updateLearningOutline(chat.id, 0, { type: "move", id: b!.id, by: -1 })!;
	assert.equal(move.rows[0]!.id, b!.id);
	assert.equal(updateLearningOutline(chat.id, 0, { type: "move", id: b!.id, by: 1 }), undefined);
	const { partId, signature } = b!.links[0]!.target;
	const repair = updateLearningOutline(chat.id, 1, { type: "save", id: a!.id, linkId: a!.links[0]!.id, chapter: "拓展", title: "自定标题", partId, signature })!;
	assert.equal(repair.rows[1]!.links[0]!.target.partId, partId);
	assert.equal(repair.rows[1]!.chapter, "拓展");
	assert.equal(updateLearningOutline(chat.id, 2, { type: "save", title: "错误", chapter: "章节", partId: "missing", signature }), undefined);
	const merge = updateLearningOutline(chat.id, 2, { type: "merge", id: b!.id, into: a!.id })!;
	assert.equal(merge.rows.length, 1);
	assert.equal(merge.rows[0]!.links.length, 2);
	const manual = updateLearningOutline(chat.id, 3, { type: "save", title: "补建", chapter: "第九章", partId, signature })!;
	assert.equal(manual.rows.length, 2);
	assert.deepEqual(chatStore.getChat(chat.id), { ...before, learningOutline: manual });
	chatStore.saveMessages(chat.id, [...ninth, ...tenth]);
	assert.deepEqual(chatStore.getChat(chat.id)!.learningOutline!.rows.map(row => row.title), ["自定标题", "补建", "10.1 基本原理"]);
});

test("practice storage is unchanged", () => {
	const chat = chatStore.createChat("独立解题", "practice");
	chatStore.saveMessages(chat.id, ninth);
	assert.equal(chatStore.getChat(chat.id)!.learningOutline, undefined);
});

const book = { file: "a".repeat(64), name: "力学.pdf", page: 401 };
const fence = (data: unknown) => "\n```pdf-reader-cite\n" + JSON.stringify(data) + "\n```\n";

test("only explicit citations in the resolved passage can suggest textbook pages", () => {
	const link = indexLearning(ninth).rows[0]!.links[0]!;
	const source = "第401页" + fence({ ...book, printed: "392", quote: "正文" }) + fence(book) + fence({ ...book, file: "b".repeat(64) });
	const pages = textbookPages(link, source);
	assert.deepEqual(pages, [book, { ...book, file: "b".repeat(64) }]);
	assert.equal(sameTextbookPage(pages[0]!, pages[1]!), false);
	assert.equal(sameTextbookPage(book, { ...book, name: "新名字.pdf" }), true);
	assert.deepEqual(textbookPages({ ...link, pages: [] }, source), []);
	for (const bad of [null, {}, { ...book, page: -1 }, { ...book, page: 1.1 }, { ...book, file: "月" }, { ...book, name: "D:/bad.pdf" }]) {
		assert.equal(textbookPage(bad), undefined);
		assert.deepEqual(textbookPages(link, fence(bad)), []);
	}
	for (const sample of ["PDF 401", JSON.stringify(book), "````markdown" + fence(book) + "````", fence(book).slice(0, -4), fence({ ...book, quote: 4 })])
		assert.deepEqual(textbookPages(link, sample), []);
});

test("one page may link to multiple explanations, survives regrouping, isolates repeated plan nodes and other sessions", async () => {
	const { updateLearningOutline: update } = await import("../src/store/chats.ts");
	const chat = chatStore.createChat("关联教材");
	const other = chatStore.createChat("对照");
	for (const id of [chat.id, other.id]) chatStore.saveMessages(id, ninth);
	const before = chatStore.getChat(chat.id)!;
	const [a, b] = before.learningOutline!.rows;
	const attach = (row: typeof a) => {
		const link = row!.links[0]!;
		return { type: "attach-page" as const, id: row!.id, linkId: link.id, page: book, partId: link.target.partId, signature: link.target.signature };
	};
	const first = attach(a), second = attach(b);
	assert.equal(update(chat.id, 0, { ...first, page: { ...book, page: 0 } }), undefined);
	assert.equal(update(chat.id, 0, { ...first, signature: "changed" }), undefined);
	assert.ok(update(chat.id, 0, first));
	assert.equal(update(chat.id, 1, first), undefined);
	assert.equal(update(chat.id, 0, second), undefined);
	assert.ok(update(chat.id, 1, second));
	assert.ok(update(chat.id, 2, { ...first, page: { ...book, page: 402 } }));
	const merged = update(chat.id, 3, { type: "merge", id: b!.id, into: a!.id })!;
	assert.deepEqual(chatStore.getChat(chat.id), { ...before, learningOutline: merged });
	chatStore.saveMessages(chat.id, [...ninth, ...tenth]);
	const [old, next] = chatStore.getChat(chat.id)!.learningOutline!.rows;
	assert.deepEqual(old!.links.map(l => l.pages?.map(p => p.page)), [[401, 402], [401]]);
	assert.equal(next!.links[0]!.pages, undefined);
	assert.equal(chatStore.getChat(other.id)!.learningOutline!.rows[0]!.links[0]!.pages, undefined);
	const detached = update(chat.id, 4, { ...first, type: "detach-page" })!;
	assert.deepEqual(detached.rows[0]!.links.map(l => l.pages?.map(p => p.page)), [[402], [401]]);
	chatStore.saveMessages(chat.id, ninth.filter(m => m.id !== "original"));
	assert.equal(update(chat.id, 5, first), undefined);
});

test("removing an inferred citation remains explicit after reindex and never edits messages", async () => {
	const { updateLearningOutline } = await import("../src/store/chats.ts");
	const chat = chatStore.createChat("引用修正");
	const messages = [...plan(9), ...position("at", "a"), assistant("explain", text("参考原文" + fence(book)))];
	chatStore.saveMessages(chat.id, messages);
	const row = chatStore.getChat(chat.id)!.learningOutline!.rows[0]!;
	const link = row.links[0]!;
	assert.ok(updateLearningOutline(chat.id, 0, { type: "detach-page", id: row.id, linkId: link.id, page: book,
		partId: link.target.partId, signature: link.target.signature }));
	chatStore.saveMessages(chat.id, [...messages, ...tenth]);
	const record = chatStore.getChat(chat.id)!;
	assert.deepEqual(record.messages, [...messages, ...tenth]);
	assert.deepEqual(record.learningOutline!.rows[0]!.links[0]!.pages, []);
});

test("distinct returns to one section keep both targets, including archived inline cards", () => {
	const marker = { id: "card", role: "custom", customType: "plan-block", details: { planCallId: "plan_init" } } as LhMessage;
	const messages = [...ninth, marker, ...position("revisit", "b"), assistant("repeat", text("再次讲解")), ...tenth];
	const index = indexLearning(messages);
	assert.equal(index.markers.get("card"), "receipt-plan9");
	assert.deepEqual(index.rows[1]!.links.map(link => link.target.messageId), ["second", "repeat"]);
	assert.equal(index.activePlan?.id, "receipt-plan10");
	const saved = accumulateOutline(undefined, indexLearning(ninth));
	assert.deepEqual(accumulateOutline(saved, index).rows, index.rows);
});

test("a refused quiz and an invalid rewrite cannot grant a link to existing prose", () => {
	const rejected = tool("quiz", "quiz", { nodeId: "a", type: "check" }, {});
	Object.assign(rejected[1]!, { isError: true });
	const index = indexLearning([...plan(9), assistant("nearby", text("过渡")), ...rejected]);
	assert.equal(index.rows.length, 0);
	const invalid = indexLearning([...ninth, ...tool("broken", "plan_init", {}, { ok: true, tree: {} })]);
	assert.equal(invalid.activePlan, undefined);
	assert.equal(invalid.plans.length, 1);
	assert.equal(invalid.rows.length, 2);
});
