import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LhMessage } from "../src/core/native-messages.ts";
import { evidenceAnswers, feedbackLines, learningEvidence, type EvidenceNote } from "../src/core/learning-evidence.ts";
import { accumulateOutline, answerReadingKey, indexLearning } from "../src/core/learning-navigation.ts";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-evidence-"));
process.env.LH_DATA_DIR = scratch;
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const { chatStore, updateLearningOutline } = await import("../src/store/chats.ts");

const user = (id: string, content: unknown) => ({ id, role: "user", content, timestamp: 1 }) as LhMessage;
const say = (id: string, text: string) => ({ id, role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: 1 }) as LhMessage;
function tool(id: string, name: string, args: object, details: unknown) {
	return [
		{ role: "assistant", id, stopReason: "toolUse", content: [{ type: "toolCall", id: name, name, arguments: args }], timestamp: 1 },
		{ role: "toolResult", id: id + "-result", toolName: name, toolCallId: name, details, isError: false, content: [], timestamp: 1 },
	] as LhMessage[];
}
function chapter(n: number) {
	const tree = { version: 1, nodes: [{ id: "intro", title: n + ".1 概念" }, { id: "later", title: n + ".2 后续" }], edges: [] };
	return [...tool("plan" + n, "plan_init", {}, { ok: true, tree }),
		...tool("pos" + n, "lesson_position", { nodeId: "intro" }, { ok: true, nodeId: "intro" }),
		say("lesson" + n, "课文 " + n)];
}
function card(id: string, props: object = {}, type = "check") {
	return tool(id, "quiz", { nodeId: "intro", type }, {
		kind: "quiz", questionText: id + " 的题面", answers: [{ label: "光速", value: "v", index: 1 }],
		dontKnow: false, answeredAt: "2026-12-20T00:00:00Z", correct: true, ...props,
	});
}
const text = "## 学习回顾\n**A 概念理解**：独立完成，对参考系的说明准确。\nB 独立推导：提示后完成，用到了 v_x。\nC 解题应用：尚未验证";
const messages = [...chapter(9), user("step", "用光钟推导"), ...card("q9"), say("summary", text),
	...chapter(10), user("continue", "懂了"), ...card("q10", { correct: false })];
function report(list: LhMessage[]) {
	const index = indexLearning(list);
	return learningEvidence(list, index, accumulateOutline(undefined, index));
}

test("plans with the same node and card IDs keep exact feedback and answer locations", () => {
	const { sections, plans } = report(messages);
	assert.equal(sections.length, 2);
	assert.deepEqual(plans.map(p => p.gaps.map(n => n.title)), [["9.2 后续"], ["10.2 后续"]]);
	assert.deepEqual(sections.map(s => s.checks.map(a => a.result)), [["选择正确"], ["选择有误"]]);
	assert.equal(sections[0]!.checks[0]!.key, answerReadingKey("q9", "quiz"));
	assert.equal(sections[1]!.checks[0]!.key, answerReadingKey("q10", "quiz"));
	assert.deepEqual(sections[0]!.feedback.map(f => f.axis), ["A", "B", "C"]);
	assert.equal(sections[0]!.feedback[1]!.target.partId, "summary-t0");
	assert.match(sections[0]!.feedback[1]!.text, /v_x/);
	assert.equal(sections[1]!.feedback.length, 0);
	assert.deepEqual(sections.map(s => s.notes), [[], []]);
});

test("no inferred grading, model examples, bare claims, cancelled or rejected cards", () => {
	const target = { messageId: "sample", partId: "sample-t0", signature: "test" };
	for (const value of ["我懂了。", "A 概念理解：独立完成", "学习回顾\nA 解题应用：作答错误", "测评蓝图\nA 概念理解：解释定义\nB 独立推导：根据题意推导", "```md\n" + text + "\n```"]) {
		assert.deepEqual(feedbackLines(value, target), []);
	}
	const failed = card("failed");
	const list = [...chapter(9), user("ok", "继续"), ...card("cancel", { dismissed: true }),
		failed[0]!, { ...failed[1], isError: true } as LhMessage, ...card("guess", {}, "predict"),
		...card("no", { dontKnow: true, answers: [] }), ...card("empty", { answers: [] })];
	const data = report(list);
	assert.deepEqual(data.sections[0]!.checks.map(c => c.result), ["预测作答", "选择了不知道"]);
	assert(data.sections[0]!.checks.every(c => !c.selectable));
	assert.equal(data.sections[0]!.notes.length, 0);
	assert.equal(data.sections[0]!.feedback.length, 0);
});

test("real answer follows an ignored live placeholder and remains separate from assistant messages", () => {
	const [call, result] = card("live");
	const data = report([...chapter(9), call!, { ...result, id: "ack", details: null } as LhMessage, result!]);
	assert.equal(data.answers.size, 1);
	assert.equal(data.answers.get("live-result")?.text, "光速");
	assert.equal(data.answers.has("lesson9"), false);
});

test("retrospectives naming another section and ungraded rubrics do not leak into the current section", () => {
	const data = report([...chapter(9), ...chapter(10),
		say("retrospective", text.replace("学习回顾", "学习回顾 · 9.1")),
		say("rubric", text.replace("学习回顾", "评分标准")),
		say("current-ten", "## 10.1 学习回顾\nA｜概念理解｜能准确解释开放系统。")]);
	assert.equal(data.sections[0]!.feedback.length, 0);
	assert.deepEqual(data.sections[1]!.feedback.map(f => f.target.messageId), ["current-ten"]);
});

test("manual links remain distinct across axes, revisions, plan changes and merges without modifying history", () => {
	const chat = chatStore.createChat("小节测评");
	chatStore.saveMessages(chat.id, messages);
	const original = chatStore.getChat(chat.id)!;
	const [one, two] = original.learningOutline!.rows;
	const index = indexLearning(messages);
	const answer = evidenceAnswers(messages, index).get("step")!;
	const note: EvidenceNote = { axis: "B", answerId: answer.id, signature: answer.signature(), support: "H2" };
	const edit = { type: "record-evidence" as const, id: one!.id, linkId: one!.links[0]!.id, note };
	assert.equal(updateLearningOutline(chat.id, 0, { ...edit, note: { ...note, signature: "wrong" } }), undefined);
	assert.equal(updateLearningOutline(chat.id, 0, { ...edit, note: { ...note, axis: "D" as "B" } }), undefined);
	assert.equal(updateLearningOutline(chat.id, 0, { ...edit, note: { ...note, answerId: "summary" } }), undefined);
	assert.ok(updateLearningOutline(chat.id, 0, edit));
	assert.equal(updateLearningOutline(chat.id, 0, edit), undefined);
	assert.ok(updateLearningOutline(chat.id, 1, { ...edit, note: { ...note, support: "提示后完成" as const } }));
	assert.ok(updateLearningOutline(chat.id, 2, { ...edit, note: { ...note, axis: "A" as const } }));
	const merged = updateLearningOutline(chat.id, 3, { type: "merge", id: one!.id, into: two!.id })!;
	assert.deepEqual(chatStore.getChat(chat.id), { ...original, learningOutline: merged });
	assert.deepEqual(learningEvidence(messages, index, merged).sections[0]!.notes.map(n => n.answer?.key), ["user:step", "user:step"]);
	chatStore.saveMessages(chat.id, [...messages, ...chapter(11)]);
	const saved = chatStore.getChat(chat.id)!.learningOutline!;
	assert.equal(saved.rows[0]!.links[1]!.evidence!.length, 2);
	const result = updateLearningOutline(chat.id, 4, { ...edit, id: two!.id, type: "remove-evidence" })!;
	assert.equal(result.rows[0]!.links[1]!.evidence![0]!.axis, "A");
});

test("edited, missing or duplicate work never silently rebinds, including image-only attempts", () => {
	const scan = (data: string) => user("image", [{ type: "image", mimeType: "image/png", data }]);
	const initial = [...chapter(9), scan("original")];
	const index = indexLearning(initial);
	const outline = accumulateOutline(undefined, index);
	const answer = evidenceAnswers(initial, index).get("image")!;
	assert.equal(answer.images, 1);
	outline.rows[0]!.links[0]!.evidence = [{ axis: "C", support: "未记录", answerId: answer.id, signature: answer.signature() }];
	for (const list of [chapter(9), [...chapter(9), scan("changed")], [...initial, scan("original")]]) {
		assert.equal(learningEvidence(list, indexLearning(list), outline).sections[0]!.notes[0]!.answer, undefined);
	}
});
