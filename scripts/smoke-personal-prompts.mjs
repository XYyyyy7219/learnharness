/** Capture the actual provider requests of an unmodified packaged Windows app. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { connect } from "puppeteer-core";

const [exeArg, outputArg, edition, upgradeArg] = process.argv.slice(2);
const outlineEditions = ["0.9.1", "0.9.2", "0.9.3", "0.9.4", "0.9.5", "0.9.6"];
const hasOutline = outlineEditions.includes(edition);
assert.ok(exeArg && outputArg && (hasOutline || ["0.8.0", "0.8.1", "0.8.2"].includes(edition)));
const navigation = edition === "0.9.5" || edition === "0.9.6" || !!process.env.LH_EXPECT_NAV_V2;
const personalByDefault = edition !== "0.8.0";
const exe = path.resolve(exeArg);
const output = path.resolve(outputArg);
fs.mkdirSync(output, { recursive: true });
const profile = upgradeArg ? path.resolve(upgradeArg) : fs.mkdtempSync(path.join(output, "empty-profile-"));
assert.equal(path.dirname(profile), output);
const data = path.join(profile, "data");
const model = { provider: "custom", id: "lh-local-prompt-capture" };
const captured = [];
const failures = [];
const legacy = "既有自定义规则（升级验收）";
const pluginFixture = path.join(data, "core-plugin-data", "flashcards", "upgrade-fixture.json");

if (!upgradeArg) assert.deepEqual(fs.readdirSync(profile), []);
const checksumFixture = () => [
	path.join(data, "settings.json"),
	path.join(data, "prompts", "prober", "10-probe-doctrine.md"),
	pluginFixture,
	...fs.readdirSync(path.join(data, "chats"))
		.filter(file => file.endsWith(".json"))
		.map(file => path.join(data, "chats", file)),
].map(file => [file, fs.readFileSync(file)]);
const before = upgradeArg ? checksumFixture() : [];
const load = !upgradeArg && process.env.LH_NAV_LOAD === "1" ? await import("./navigation-load.mjs") : null;
const fixture = load && await load.seedLoad(data);
let finishLoad;
const finished = new Promise(resolve => { finishLoad = resolve; });
const sectionsToText = sections => sections.map(s => (s.enabled ? s.overrideText : s.sourceText).trim())
	.filter(Boolean).join("\n\n---\n\n");
const texts = content => typeof content === "string" ? content : (content ?? []).map(part => part.text ?? "").join("");
let expected;
let step = "";
let turnSequence = 0;
let continueSwitch;
const switching = new Promise(resolve => { continueSwitch = resolve; });
function reply(body, choice, res) {
	const chunk = (delta, finish_reason) => JSON.stringify({
		id: "chatcmpl-capture", object: "chat.completion.chunk", created: 1, model: body.model,
		choices: [{ index: 0, delta, finish_reason }],
	});
	const delta = choice.tool ? { role: "assistant", tool_calls: [{
		index: 0, id: "call_capture_" + ++turnSequence, type: "function",
		function: { name: choice.tool, arguments: JSON.stringify(choice.args) },
	}] } : { role: "assistant", content: choice.text };
	res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
	if (choice.before) res.write("data: " + chunk({role:"assistant",content:choice.before},null)+"\n\n");
	res.end("data: " + chunk(delta, null) + "\n\ndata: " + chunk({}, choice.tool ? "tool_calls" : "stop") + "\n\ndata: [DONE]\n\n");
}
function teacherReply(messages) {
	const called = name => messages.some(m => m.tool_calls?.some(call => call.function?.name === name));
	if (!called("plan_init")) return { tool: "plan_init", args: { mermaid: "graph TD\nvelocity[速度] --> distance[位移]",
		...(navigation && {chapter:"第1章",change:"new",book:"合成力学",edition:"演示版"}) } };
	if (navigation && step === "teach") {
		const n = messages.flatMap(m=>m.tool_calls ?? []).filter(c=>c.function.name==="lesson_position").length;
		const unit = {chapter:"第1章",nodeId:"velocity"};
		if (n===0) return {tool:"lesson_position",args:{...unit,kind:"chapter-plan",title:"运动学路线"}};
		if (n===1) return {before:"# 第1章 学习计划\n先速度再位移。",tool:"lesson_position",
			args:{...unit,section:"§1 运动",kind:"section-plan",title:"本节路线"}};
		if (n===2) return {before:"# 第1章 §1 运动｜学习计划\n\n|教学单元|要弄清的问题|学到什么程度|\n|---|---|---|\n|速度|速度如何变化|推出速度方程|",
			tool:"lesson_position",args:{...unit,section:"§1 运动",kind:"lesson",title:"速度"}};
	}
	if (personalByDefault && step === "teach" && !called("lesson_position")) return { tool: "lesson_position", args: { nodeId: "velocity",
		...(navigation && {chapter:"第1章",section:"§1 运动",title:"速度",kind:"lesson"}) } };
	if (step === "assessment") return { text: "A 概念理解：最高点速度为零。B 独立推导：待测。C 解题应用：待测。" };
	if (step === "paper") return { text: "章末模拟卷\n第 1 题｜AI 原创题｜5 分\n推导匀加速位移。条件 2 分，推理 3 分。" };
	if (step === "partial") return { text: "已收到第一部分。" };
	if (step === "submit") return { text: "整卷已提交。按原标准计 5 分。" };
	return { text: "先建立速度方程。速度阶段结束，等继续。" };
}
const practiceReplies = {
	practice: "已收到题目。请发你的尝试。",
	H1: "核对你写下的最高点条件。",
	H2: "想一想能量守恒。",
	H3: "比较起点与最高点的机械能。",
	H4: "只写到指定的能量关系，停在这里。",
};
const mock = http.createServer(async (req, res) => {
	try {
		if (req.url === "/v1/models") {
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ object: "list", data: [{ id: model.id }] }));
			return;
		}
		assert.equal(req.url, "/v1/chat/completions");
		// A multi-byte Chinese character can straddle two network chunks.
		req.setEncoding("utf8");
		let raw = "";
		for await (const chunk of req) raw += chunk;
		const body = JSON.parse(raw);
		const descriptions = Object.fromEntries((body.tools ?? []).map(t => [t.function.name, t.function]));
		const names = Object.keys(descriptions);
		const role = names.includes("probe_done") ? "prober"
			: names.includes("plan_init") ? "teacher"
				: names.includes("conclude") ? "practice"
					: step === "side-exam" ? "side" : null;
		if (!role) return reply(body, { text: "隔离验收" }, res);
		const system = body.messages.filter(m => ["system", "developer"].includes(m.role)).map(m => texts(m.content)).join("\n\n");
		const record = { step, role, system, instructions: body.instructions, systemMessages: body.messages.filter(m => ["system", "developer"].includes(m.role)), tools: Object.values(descriptions) };
		captured.push(record);
		fs.writeFileSync(path.join(output, edition + (upgradeArg ? "-upgrade" : "") + "-model-requests.json"), JSON.stringify(captured, null, 2));
		if (role === "side") {
			assert.match(system, /## Side questions/);
			assert.match(system, /未交整卷的模拟考试只澄清题面/);
			assert.match(system, /During an unsubmitted mock exam, clarify the stated question only/);
			return reply(body, { text: "我可以澄清题面中的条件。" }, res);
		}
		assert.equal(system, expected[role], role + " transport prompt differs from the full resolved settings view");
		if (personalByDefault) {
			assert.match(system, /独立解题（Problem Solving V2.2）/);
			assert.equal(system.match(/# 个人学习模式/g)?.length, 1);
			assert.ok(names.includes("read_learning_history"));
			assert.doesNotMatch(system, /A single question can reveal several strands|A problem may take many claims/);
			if (role === "prober") assert.match(descriptions.probe_done.description, /direct teaching request is sufficient/);
			if (role === "teacher") {
				assert.ok(names.includes("lesson_position"));
				if (navigation) {
					assert.match(system, /教材教学 V2\.4/);
					assert.match(JSON.stringify(descriptions.lesson_position.parameters), /section-plan/);
					assert.match(JSON.stringify(descriptions.plan_init.parameters), /revise/);
				}
				assert.match(system, /讲完一个完整阶段就可以停下来/);
				assert.match(system, /A 概念理解、B 独立推导、C 解题应用/);
				assert.match(system, /明确整卷提交后才按原标准集中批改/);
			}
			if (role === "practice") {
				if (navigation) assert.doesNotMatch(system, /教材教学 V2\./);
				assert.match(system, /H1 .*H2 .*H3 .*H4 /);
				assert.match(descriptions.conclude.description, /agrees to close/);
				assert.match(JSON.stringify(descriptions.conclude.parameters), /"H1"/);
				assert.doesNotMatch(JSON.stringify(descriptions.conclude.parameters), /"R[0-5]"/);
			}
		} else {
			assert.doesNotMatch(system, /Problem Solving V2.2/);
			assert.ok(!names.includes("read_learning_history"));
			if (role === "prober") assert.match(descriptions.probe_done.description, /A topic request alone isn't that evidence/);
		}
		if (role === "prober") {
			return reply(body, { tool: "probe_done", args: { assessment: {
				strands: [{ strand: "匀加速运动", assessment: "尚未检验" }], summary: "已预习，直接讲速度推导",
			} } }, res);
		}
		if (role === "teacher" && step === "load" && load) {
			res.writeHead(200, { "content-type": "text/event-stream" });
			const push = (delta, finish_reason = null) => res.write("data: " + JSON.stringify({
				id: "combined", object: "chat.completion.chunk", created: 1, model: body.model,
				choices: [{ index: 0, delta, finish_reason }],
			}) + "\n\n");
			push({ role: "assistant", content: "并行验收中" });
			const tick = setInterval(() => push({ content: " ·" }), 250);
			try { await Promise.race([finished, sleep(25000, null, { ref: false })]); } finally { clearInterval(tick); }
			push({ content: "并行验收结束" });
			push({}, "stop");
			res.end("data: [DONE]\n\n");
			return;
		}
		if (role === "teacher" && step === "switch") {
			await switching;
			return reply(body, { text: "切换课堂后的唯一答复" }, res);
		}
		if (role === "teacher") return reply(body, teacherReply(body.messages), res);
		reply(body, { text: practiceReplies[step] ?? "已收到。" }, res);
	} catch (err) {
		failures.push(err);
		res.writeHead(500, { "content-type": "application/json" });
		res.end(JSON.stringify({ error: { message: String(err) } }));
	}
});

async function until(probe, label, timeout = 45_000) {
	const deadline = Date.now() + timeout;
	let failure;
	while (Date.now() < deadline) {
		if (failures.length) throw failures[0];
		try {
			const result = await probe();
			if (result) return result;
		} catch (err) { failure = err; }
		await sleep(250);
	}
	throw new Error("Timed out " + label, { cause: failure });
}

mock.listen(0, "127.0.0.1");
await once(mock, "listening");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LH_|ELECTRON_RUN_AS_NODE|OPENAI_|ANTHROPIC_|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)/i.test(key)));
env.LH_UPDATE_FEED = "http://127.0.0.1:1/";
const child = spawn(exe, ["--user-data-dir=" + profile, "--remote-debugging-port=0", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"],
	{ cwd: path.dirname(exe), env, windowsHide: true, stdio: "ignore" });
const exit = once(child, "exit");
let browser;
try {
	const endpoint = await until(async () => {
		if (child.exitCode !== null) throw new Error("Desktop exited " + child.exitCode);
		const [port] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split(/\r?\n/);
		return (await fetch("http://127.0.0.1:" + port + "/json/version").then(r => r.json())).webSocketDebuggerUrl;
	}, "waiting for desktop debugging endpoint");
	browser = await connect({ browserWSEndpoint: endpoint, defaultViewport: null });
	const page = await until(async () => (await browser.pages()).find(p => p.url().startsWith("http://127.0.0.1:")), "waiting for desktop window");
	await (await page.createCDPSession()).send("Emulation.setFocusEmulationEnabled", { enabled: true });
	const api = (route, method = "GET", body, headers) => page.evaluate(async request => {
		const response = await fetch(request.route, {
			method: request.method,
			...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
			headers: { "content-type": "application/json", ...request.headers },
		});
		const raw = await response.text();
		let result;
		try { result = JSON.parse(raw); } catch { result = raw; }
		return { ok: response.ok, status: response.status, etag: response.headers.get("etag"), result };
	}, { route, method, body, headers });
	const checked = async (...args) => {
		const response = await api(...args);
		assert.ok(response.ok, args[0] + ": " + response.status + " " + JSON.stringify(response.result));
		return response;
	};
	assert.match(fs.readFileSync(path.join(profile, "logs", "main.log"), "utf8"), /data dir:/);
	assert.ok(fs.readFileSync(path.join(profile, "logs", "main.log"), "utf8").includes(data));
	const { result: sections } = await checked("/api/settings/prompts");
	expected = Object.fromEntries(Object.entries(sections).map(([role, entries]) => [role, sectionsToText(entries)]));
	if (upgradeArg) {
		assert.ok(expected.prober.includes(legacy));
		assert.match(expected.prober, /Problem Solving V2.2/);
		const { result: { chats } } = await checked("/api/chats");
		assert.equal(chats.length, 2);
		await checked("/api/plugins");
		for (const [file, bytes] of before) assert.deepEqual(fs.readFileSync(file), bytes, file);
		// Reconfigure only this disposable QA profile for the newly bound fixture server.
	} else {
		assert.ok(Object.values(sections).flat().every(s => s.overrideText === null && !s.enabled));
		assert.ok(!fs.existsSync(path.join(data, "prompts")));
	}
	const { etag } = await checked("/api/custom-provider");
	await checked("/api/custom-provider", "POST", {
		baseUrl: "http://127.0.0.1:" + mock.address().port + "/v1",
		authMode: "keyless", manualModels: [model.id],
	}, { "if-match": etag });
	if (!upgradeArg) await checked("/api/settings/models", "PUT", { strong: { model }, cheap: { model }, vision: { model } });
	const create = async (kind, title) => (await checked("/api/chats", "POST", { kind, title })).result.id;
	const send = async (id, key, text, role, assertRecord = () => true) => {
		step = key;
		const start = captured.length;
		const previous = (await checked("/api/chats/" + id)).result.messages.length;
		await checked("/api/chat", "POST", { chatId: id, input: { type: "text", text } });
		return until(async () => {
			const { result } = await checked("/api/chats/" + id);
			if (!captured.slice(start).some(r => r.role === role) || result.turnInFlight || !assertRecord(result)) return false;
			return result.messages.slice(previous).some(m => m.role === "assistant" && m.stopReason === "stop") && result;
		}, "finishing " + key);
	};
	if (upgradeArg) {
		for (const [file, bytes] of before.slice(1)) assert.deepEqual(fs.readFileSync(file), bytes, file);
		const saved = JSON.parse(before[0][1]);
		const current = JSON.parse(fs.readFileSync(before[0][0]));
		assert.deepEqual(current.agent, saved.agent);
		assert.deepEqual(current.models, saved.models);
		assert.deepEqual(current.general, saved.general);
		const teach = await create("teach", "升级后新教学会话");
		await send(teach, "teach", "我已预习，请直接讲。", "teacher");
		assert.ok(captured.find(entry => entry.role === "prober")?.system.includes(legacy));
	} else {
		const teach = await create("teach", "空白档案教学验收");
		const lesson = await send(teach, "teach", "我已预习，请直接讲恒力模型的速度推导，先讲第一阶段。", "teacher", record =>
			record.messages.some(m => m.role === "toolResult" && m.toolName === (personalByDefault ? "lesson_position" : "plan_init") && m.details?.ok !== false));
		assert.ok(lesson.messages.some(m => m.role === "toolResult" && m.toolName === "probe_done" && m.details?.ok === true));
		if (hasOutline) {
			const first = lesson.learningOutline.rows[navigation ? 1 : 0];
			assert.equal(first.title, navigation ? "§1 运动" : "速度");
			if (navigation) {
				assert.equal(first.chapter, "第1章");
				assert.equal(first.book, "合成力学");
				assert.equal(first.edition, "演示版");
				const delivered = lesson.learningOutline.rows.flatMap(row=>row.links);
				assert.deepEqual(delivered.map(l=>l.kind),["chapter-plan","section-plan","lesson"]);
				assert.equal(new Set(delivered.map(l=>l.target.partId)).size,3);
				assert.equal(first.links[1].title, "速度");
				console.log("One teaching turn delivered separate chapter, section and lecture passages");
				assert.ok(lesson.messages.some(m => m.toolName === "plan_init" && m.details?.change === "new"));
			}
			assert.equal(first.links[0].nodeId, "velocity");
			assert.ok(lesson.messages.some(m => m.id === first.links[0].target.messageId && m.role === "assistant"));
		}
		const practice = await create("practice", "空白档案练习验收");
		await send(practice, "practice", "竖直上抛小球，初速度 v，求最高点。", "practice");
		if (hasOutline && edition !== "0.9.1") {
			// Hold one real UI submission at the local mock. Switching away and
			// back must reattach without submitting, stopping or duplicating it.
			step = "switch";
			await page.goto(new URL("/chat/" + teach, page.url()).href, { waitUntil: "domcontentloaded" });
			const open = async id => {
				const row = 'button[data-session-id="' + id + '"]';
				await page.waitForSelector(row, { visible: true, timeout: 10000 });
				await page.click(row);
				await page.waitForFunction(id => location.pathname.endsWith("/" + id), {timeout: 10000}, id);
			};
			const editor = '[data-attachment-composer] [data-file-path-input]';
			await page.waitForSelector(editor, { visible: true });
			await page.click(editor);
			await page.keyboard.sendCharacter("切换期间请继续推导。");
			await page.click('[data-attachment-composer] button[aria-label="发送"]');
			await until(() => captured.some(entry => entry.step === "switch"), "opening local mock turn", 10000);
			await open(practice);
			await open(teach);
			assert.equal((await checked("/api/chats/" + teach)).result.turnInFlight, true);
			continueSwitch();
			await page.waitForFunction(() => document.querySelector("[data-session-find-root]")?.textContent.includes("切换课堂后的唯一答复"), {timeout: 12000});
			await until(async () => !(await checked("/api/chats/" + teach)).result.turnInFlight, "settling reattached turn");
			assert.equal(captured.filter(entry => entry.step === "switch").length, 1);
			const final = (await checked("/api/chats/" + teach)).result;
			assert.equal(final.messages.filter(m => m.role === "assistant" && m.content.some(p => p.text === "切换课堂后的唯一答复")).length, 1);
			console.log("Reattached one in-flight teaching turn after visiting practice");
		}
		if (personalByDefault) {
			for (const [key, text] of [
				["assessment", "继续进入小节测评，请分开记录 A、B、C。"],
				["paper", "请出章末模考，固定题面与分值。"],
				["partial", "分段提交第一部分，还没交卷。"],
			]) await send(teach, key, text, "teacher");
			const { result: { messages } } = await checked("/api/chats/" + teach);
			const paper = messages.find(m => m.role === "assistant" && m.content.some(part => part.text?.startsWith("章末模拟卷")));
			assert.ok(paper?.id);
			step = "side-exam";
			const side = await checked("/api/chats/" + teach + "/side-chats", "POST", {
				text: "整卷尚未提交，能先给一道题的公式吗？",
				anchor: { messageId: paper.id, partId: paper.id + "-t0", blockIndex: 0, blockText: "章末模拟卷" },
			});
			assert.match(side.result, /我可以澄清题面中的条件/);
			assert.ok(captured.some(entry => entry.role === "side"));
			await send(teach, "submit", "整卷提交，按原题评分。", "teacher");
			for (const level of ["H1", "H2", "H3", "H4"]) {
				await send(practice, level, "只给 " + level + " 提示，别给最终答案。", "practice");
			}
			assert.ok(!fs.existsSync(path.join(data, "prompts")), "fresh profile must not need generated overrides");
		}
		if (load) {
			step = "load";
			const requests = () => captured.filter(e => e.step === "load" && e.role === "teacher").length;
			await load.checkLoad(page, page.url(), fixture, () => until(requests, "load start", 15000), finishLoad, requests);
		}
		if (!personalByDefault || hasOutline) {
			await checked("/api/settings/prompts/prober/10-probe-doctrine.md", "PUT", { text: legacy });
			await checked("/api/settings/agent", "PUT", { prompts: { "prober/10-probe-doctrine.md": true } });
			await checked("/api/settings/general", "PUT", { autoUpdate: false });
			fs.mkdirSync(path.dirname(pluginFixture), { recursive: true });
			fs.writeFileSync(pluginFixture, JSON.stringify({ cards: ["已有插件记录"] }));
		}
	}
	console.log(JSON.stringify({ edition, upgrade: !!upgradeArg, profile, captured: captured.map(({ role, step, system }) => ({ role, step, chars: system.length })) }));
	await page.close();
	const [code] = await Promise.race([exit, sleep(12_000, [], { ref: false })]);
	assert.equal(code, 0);
} finally {
	finishLoad();
	continueSwitch();
	browser?.disconnect();
	if (child.exitCode === null) child.kill();
	mock.closeAllConnections();
	mock.close();
}
