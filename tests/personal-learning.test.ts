import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { LhMessage } from "../src/core/native-messages.ts";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-personal-test-"));
process.env.LH_DATA_DIR = scratch;
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const { chatStore } = await import("../src/store/chats.ts");
const { effectivePromptSegments, learningModesEnabled } = await import("../src/agent/prompt-segments.ts");
const { composeInstructions, createTeacherAgent } = await import("../src/agent/teacher-agent.ts");
const { derivePlanStatuses, derivePlanStatusesLh } = await import("../src/core/contracts/plan.ts");
const { phaseAt3, phaseAt3Lh } = await import("../src/core/phases.ts");
const { newUserMessage } = await import("../src/core/native-messages.ts");
const { projectView } = await import("../src/core/view.ts");
const { newCompactionMarker, serializeForSummary } = await import("../src/core/compaction.ts");
const { probeDoneTool } = await import("../src/agent/tools/probe.ts");
const { learningHistoryTool } = await import("../src/agent/tools/learning-history.ts");
const { jobStore } = await import("../src/store/jobs.ts");

const settings = path.join(scratch, "settings.json");
const switches = (): Record<string, boolean> => JSON.parse(fs.readFileSync(settings, "utf8")).agent.prompts;
function profile(command: string) {
	return execFileSync(process.execPath, ["scripts/learning-profile.mjs", command], { encoding: "utf8", stdio: "pipe" });
}

test("an empty profile composes V2.2 defaults without writing settings or prompt files", () => {
	const preset = path.join(process.cwd(), "profiles", "personal-v1");
	const manifest = JSON.parse(fs.readFileSync(path.join(preset, "segments.json"), "utf8")) as string[];
	const seen = new Set<string>();
	for (const kind of ["prober", "teacher", "practice"] as const) {
		const segments = effectivePromptSegments(kind, {});
		for (const segment of segments.filter(segment => manifest.includes(segment.path))) {
			seen.add(segment.path);
			assert.equal(segment.sourceText, fs.readFileSync(path.join(preset, segment.path), "utf8"));
			assert.equal(segment.enabled, false);
			assert.equal(segment.overrideText, null);
		}
		assert.match(composeInstructions(kind, {}), /独立解题（Problem Solving V2.2）/);
	}
	assert.deepEqual([...seen].sort(), [...manifest].sort());
	assert.ok(learningModesEnabled({}));
	assert.equal(fs.existsSync(settings), false);
	assert.equal(fs.existsSync(path.join(scratch, "prompts")), false);
});

test("enable, compare, restore and refuse conflicting files without altering existing records", () => {
	const prior = { version: 1, general: { autoUpdate: false }, agent: { prompts: { "teacher/55-images.md": true, "system-prompt.md": false } } };
	fs.writeFileSync(settings, JSON.stringify(prior));
	const old = chatStore.createChat("既有章节");
	chatStore.saveMessages(old.id, [newUserMessage("原有作答")]);
	const oldFile = path.join(scratch, "chats", old.id + ".json");
	const bytes = fs.readFileSync(oldFile);
	profile("enable");
	profile("enable");
	for (const kind of ["teacher", "prober", "practice"] as const) {
		assert.match(composeInstructions(kind, switches()), /独立解题（Problem Solving V2.2）/);
		assert.ok(effectivePromptSegments(kind, switches()).some(s => s.enabled));
	}
	assert.ok(learningModesEnabled(switches()));
	profile("original");
	assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")), prior);
	assert.ok(learningModesEnabled(switches()));
	for (const kind of ["teacher", "prober", "practice"] as const) assert.equal(composeInstructions(kind, switches()), composeInstructions(kind));
	const file = path.join(scratch, "prompts", "system-prompt.md");
	const installed = fs.readFileSync(file);
	fs.writeFileSync(file, "我的自定义规则");
	assert.throws(() => profile("enable"), /Custom override/);
	assert.equal(fs.readFileSync(file, "utf8"), "我的自定义规则");
	assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")), prior);
	assert.deepEqual(fs.readFileSync(oldFile), bytes);
	fs.writeFileSync(file, installed);
});

test("an untested handoff and two native teaching positions advance both maps with no question or answer", async () => {
	profile("enable");
	const chat = chatStore.createChat("位置测试");
	const got: string[] = [];
	const done = probeDoneTool({ chatId: chat.id, chatStore, deliver: msg => got.push(msg.content) }, true).probe_done!;
	const assessment = { assessment: { strands: [{ strand: "恒加速度", assessment: "尚未检验" }] } };
	const receipt = await done.execute("p", assessment);
	assert.equal((receipt.details as { ok: boolean }).ok, true);
	assert.match(got[0]!, /当轮开始/);
	const faux = createFauxCore({});
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("plan_init", { mermaid: "graph TD\n v[速度] --> s[位移]" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("lesson_position", { nodeId: "v" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("lesson_position", { nodeId: "s" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("lesson_position", { nodeId: "missing" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("教学继续。")]),
	]);
	// The handoff already ran above. Start the teacher with its genuine acknowledged seam.
	const seam: LhMessage[] = [
		{ ...fauxAssistantMessage(fauxToolCall("probe_done", assessment, { id: "p" }), { stopReason: "toolUse" }), id: "assistant-p" },
		{ id: "receipt-p", role: "toolResult", toolName: "probe_done", toolCallId: "p", content: receipt.content, details: receipt.details, isError: false, timestamp: 1 },
	];
	const ctx = { chatId: chat.id, chatStore, jobStore, spawn() {} };
	const engine = { model: faux.getModel(), streamFn: faux.streamSimple };
	const agent = createTeacherAgent(ctx, { engine, messages: seam, promptSwitches: switches() });
	await agent.prompt("开始讲");
	const history = agent.state.messages.map((m, i) => ({ ...m, id: `m${i}` })) as LhMessage[];
	chatStore.saveMessages(chat.id, history);
	const reopened = chatStore.getChat(chat.id)!;
	const view = projectView(reopened.messages);
	const native = derivePlanStatusesLh(reopened.tree!, reopened.messages);
	assert.deepEqual(native, { current: "s", visited: new Set(["v"]) });
	assert.deepEqual(derivePlanStatuses(reopened.tree!, view), native);
	assert.equal(phaseAt3Lh(reopened.messages), "teach");
	assert.equal(phaseAt3(view), "teach");
	assert.equal(reopened.messages.some(m => m.role === "toolResult" && ["quiz", "explain", "probe", "recall"].includes(m.toolName)), false);
	profile("original");
	assert.ok(createTeacherAgent(ctx, { engine, promptSwitches: switches() }).state.tools.some(tool => tool.name === "lesson_position"));
});

test("resume an exact paper before compaction and retain the order of image submissions without interpreting them", async () => {
	const book = chatStore.createChat("习题集甲");
	const paper = "章末模拟卷\n题一 5 分。评分标准固定。";
	const photo = { type: "image" as const, mimeType: "image/png", data: "syntheticImageBytes" };
	const attempt = newUserMessage("分段一，尚未交卷", [photo, photo]);
	chatStore.saveMessages(book.id, [newUserMessage(paper), attempt, newCompactionMarker("摘要省略原卷", { firstKeptMessageId: attempt.id, tokensBefore: 123, at: "fixture" })]);
	const next = chatStore.createChat("接上次练习", "practice");
	const history = learningHistoryTool({ chatId: next.id, chatStore });
	const read = await history.execute("lookup", { session: book.title, query: "模拟卷", offset: 0 });
	assert.equal(read.content[0]?.type, "text");
	const page = JSON.parse((read.content[0] as { text: string }).text);
	assert.ok(page.excerpt.includes(paper));
	assert.equal(page.total, page.excerpt.length);
	assert.doesNotMatch(JSON.stringify(read), /syntheticImageBytes|摘要省略原卷/);
	const summary = serializeForSummary([attempt]);
	assert.match(summary, /分段一，尚未交卷/);
	assert.equal(summary.match(/\[image\]/g)?.length, 2);
	chatStore.createChat(book.title);
	const ambiguous = await history.execute("ambiguous", { session: book.title });
	assert.equal((ambiguous.details as { ok: boolean }).ok, false);
});
