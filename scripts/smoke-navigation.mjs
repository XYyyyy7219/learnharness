/** node --import tsx scripts/smoke-navigation.mjs <preview.exe> <output-directory> */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { connect } from "puppeteer-core";

const exe = path.resolve(process.argv[2]), out = path.resolve(process.argv[3]);
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(out, "profile-"));
process.env.LH_DATA_DIR = path.join(profile, "data");
const { chatStore } = await import("../src/store/chats.ts");
const chat = chatStore.createChat("大学物理 · 狭义相对论");
const file = path.join(profile, "data", "chats", chat.id + ".json");
const { buildSubagentSteer } = await import("../src/core/contracts/jobs.ts");
const other = chatStore.createChat("会话切换 · 参照课");
const messages = [];
const workspace = process.env.LH_WORKSPACE_TEST === "1";
const evidence = process.env.LH_EVIDENCE_TEST === "1";
const text = text => ({ type: "text", text });
function user(content) { messages.push({ id: "u" + messages.length, role: "user", timestamp: Date.now(), content }); }
function say(id, content) {
	messages.push({ id, role: "assistant", model: "test", api: "openai-completions", provider: "fixture", timestamp: Date.now(),
		content: typeof content === "string" ? [text(content)] : [content], stopReason: typeof content === "string" ? "stop" : "toolUse",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
}
function tool(name, args, details) {
	const id = "tool" + messages.length;
	say(id, { type: "toolCall", name, id: name, arguments: args });
	messages.push({ id: id + "r", role: "toolResult", toolName: name, toolCallId: name, isError: false, content: [text("ok")], details, timestamp: Date.now() });
}
function plan(labels) {
	const nodes = labels.map((title, i) => ({ id: ["intro","interval","later"][i], title }));
	const tree = { nodes, version: 1, edges: [{ from: "intro", to: "interval" },{ from: "interval", to: "later" }] };
	tool("plan_init", { mermaid: "graph TD" }, { ok: true, tree });
	chatStore.saveTree(chat.id, tree);
}
function teach(nodeId, id, title, body) {
	tool("lesson_position", { nodeId }, { ok: true, nodeId });
	say(id, "## " + title + "\n\n" + body);
}
user("我已预习第九章，先讲狭义相对论的两个基本原理。");
tool("probe_done", {}, { ok: true });
plan(["9.1 基本原理", "9.2 时空度量的相对性", "9.3 时空变换及其推论"]);
teach("intro", "nine", "9.1 基本原理", "物理定律在所有惯性参考系中具有相同的形式。真空中的光速对所有惯性观察者相同。");
if (evidence) {
	const question = "真空中，光速是否随惯性观察者的运动状态而改变？";
	const options = ["不改变", "改变"];
	tool("quiz", { question, nodeId: "intro", type: "check", options, correctAnswer: "不改变", explanation: "真空光速是常量。" },
		{ kind: "quiz", tool: "quiz", questionType: "check", questionText: question, correct: true, dontKnow: false,
			options: options.map((label, i) => ({ index: i + 1, label })), correctIndices: [1], answeredAt: new Date().toISOString(),
			answers: [{ label: "不改变", value: "不改变", index: 1 }], explanation: "真空光速是常量。" });
	say("check-summary", "## 测评反馈\nA 概念理解：已答对光速不变的判断题。\nB 独立推导：尚未验证。\nC 解题应用：待测。");
}
user("继续讲时空度量。");
teach("interval","interval","9.2 时空度量的相对性","测量一根运动尺的长度，需要在观察者所在参考系中同时测量尺的两端。");
if (evidence) {
	user("我想先试试推导时间膨胀。");
	say("prompt", "以横向光钟为例，分别在车厢系和地面系观察。可以先画出半个周期里光的路径。");
	messages.push({ id: "derivation", role: "user", timestamp: Date.now(),
		content: [text("光钟的镜间距为 L，车厢系中 Δτ = 2L/c。在地面系，半程有 (cΔt/2)² = L² + (vΔt/2)²，所以 Δt = Δτ/√(1−v²/c²)。")] });
	say("evidence-review", "## 学习回顾\n\n**A 概念理解**：已区分固有时与坐标时，作答中明确标出了两个参考系。\n\n**B 独立推导**：提示后完成。画出光钟的半程路径后，独立列方程并化简。\n\n**C 解题应用**：尚未验证，未提交应用题。");
}
for (let i = 0; i < 160; i++) {
	user("第 " + (i + 1) + " 次练习 · 如何判断两个事件是否同时发生？");
	say("practice" + i, i === 76 ? "历史定位实验\n\n" + "选定参考系后计算 $E=mc^2$。\n\n".repeat(48) : "先明确参考系，再比较两地已经同步的时钟。两事件的时间坐标相等，才称它们在这个参考系中同时发生。");
}
user("进入下一章。");
plan(["10.1 热力学系统", "10.2 平衡态", "10.3 温度"]);
if (workspace) {
	const step = {nodeId:"intro", kind:"section-plan", title:"10.1 热力学系统"};
	tool("lesson_position", step, { ok:true, ...step });
	say("sectionten", "## 10.1 热力学系统｜小节学习计划\n\n先确定研究对象，再讨论边界与能量。\n\n| 单元 | 目标 |\n|---|---|\n| 系统与环境 | 明确边界 |\n| 热与功 | 辨别过程 |");
	user("继续");
}
teach("intro","ten","10.1 热力学系统","选定研究对象，并区分系统与外界。交换能量和物质的方式决定了边界条件。");
for (let i = 0; i < 8; i++) { user("复习问题 " + (i + 1)); say("tail" + i,"可以先从系统边界入手，再判断是否有能量交换。"); }
chatStore.saveMessages(chat.id, messages);
const before = fs.readFileSync(file, "utf8");
chatStore.saveMessages(other.id, [...messages.slice(-2), buildSubagentSteer(
	{ id: "summary", kind: "pdf", toolCallId: "pdf-1" },
	{ path: "book.pdf", question: "公式", brief: "摘要中的公式 $E=mc^2$", pagesRead: [1], pagesConsulted: [1] },
)]);
const otherFile = path.join(profile, "data", "chats", other.id + ".json");
const otherBefore = fs.readFileSync(otherFile, "utf8");
assert.equal(JSON.parse(before).learningOutline.rows.length, 3);
console.log("Fixture", profile, messages.length);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LH_|ELECTRON_RUN_AS_NODE|OPENAI_|ANTHROPIC_|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)/i.test(key)));
env.LH_UPDATE_FEED = "http://127.0.0.1:1/";
const until = async fn => {
	for (let i = 0; i < 160; i++) { try { const r = await fn(); if (r) return r; } catch {} await delay(250); }
	throw Error("Timeout: " + fn);
};
const textbook = evidence || process.env.LH_TEXTBOOK_TEST === "1";
for (let round = 0; round < (textbook ? 3 : 2); round++) {
	const child = spawn(exe, ["--user-data-dir=" + profile, "--remote-debugging-port=0",
		"--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-features=CalculateNativeWinOcclusion"],
		{ cwd: path.dirname(exe), env, windowsHide: true, stdio: "ignore" });
	const exit = once(child, "exit");
	let browser, page;
	try {
		const endpoint = await until(async () => {
			const port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0];
			return (await fetch("http://127.0.0.1:" + port + "/json/version").then(r => r.json())).webSocketDebuggerUrl;
		});
		browser = await connect({ browserWSEndpoint: endpoint, defaultViewport: null, protocolTimeout: 45000 });
		page = await until(async () => (await browser.pages()).find(p => p.url().startsWith("http://127.0.0.1:")));
		await page.bringToFront();
		page.on("pageerror", e => console.log("Renderer", e.message.slice(0, 240)));
		const writes = [];
		page.on("request", req => {
			const url = new URL(req.url());
			if (req.method() !== "GET" && (url.pathname.startsWith("/api/chat") || url.pathname.includes("completions"))) writes.push(url.pathname);
		});
		await page.setViewport({ width: 1440, height: 900 });
		await page.goto(new URL("/chat/" + chat.id, page.url()).href, { waitUntil: "domcontentloaded" });
		// Keep browser input, screenshot capture and the intentional settle
		// delays distinct when diagnosing a slow desktop run.
		const timed = async (step, fn) => {
			if (!process.env.LH_NAV_TIMING) return fn();
			const start = performance.now();
			try { return await fn(); }
			finally { console.log("Timing", step, Math.round(performance.now() - start), "ms"); }
		};
		const click = async sel => {
			await timed("ready " + sel, () => page.waitForSelector(sel, { visible: true, timeout: 12000 }));
			await timed("click " + sel, () => page.click(sel));
		};
		const button = async name => {
			const found = await page.evaluate(name => {
				const btn = Array.from(document.querySelectorAll("button")).find(b => b.textContent.trim() === name && b.offsetWidth);
				if (btn) btn.click();
				return !!btn;
			}, name);
			assert(found, name);
		};
		const shot = name => timed("shot " + name, () => page.screenshot({ path: path.join(out, name + ".png") }));
		const land = async id => {
			const selector = '[data-reading-key="' + id + '-t0"].lh-source-highlight';
			await timed("target " + id, () => page.waitForSelector(selector, { timeout: 11000 }));
			await delay(820);
			const y = await page.$eval(selector, e => e.getBoundingClientRect().top);
			console.log("Landed", id, y);
			assert(y >= 0 && y < 300);
		};
		const dir = '[data-testid="outline-chip"]', map = '[data-testid="plan-chip"]', node = '[data-testid="plan-node-intro"]';
		await page.waitForSelector(dir);
		await delay(1800);
		if (workspace) {
			const pane = '[data-testid="section-tab"]';
			const outline = 'aside[aria-label="学习目录"]';
			const pdf = '[data-session-plugin-panel-expanded] .pdf-reader';
			const tab = async title => {
				await page.waitForFunction(name => [...document.querySelectorAll('[role="tab"]')].some(el => el.textContent.includes(name)), { timeout: 4600 }, title);
				await page.evaluate(name => [...document.querySelectorAll('[role="tab"]')].find(el => el.textContent.includes(name)).click(), title);
			};
			const visible = sel => page.waitForSelector(sel, {visible: true, timeout: 6000});
			if (!round) {
				await click(map);
				await click(node);
				await land("ten");
				await click(dir);
				await click(outline + ' [aria-label="固定目录"]');
				await click('[data-testid="section-pin"]');
				await visible(pane);
				await page.waitForFunction(s => document.querySelector(s).innerText.includes("边界与能量"), {}, pane);
				await shot("01-section");
				await click('button[aria-label="PDF 阅读器"]');
				await visible(pdf);
				const fileInput = await page.waitForSelector(pdf + ' input[type=file]');
				await fileInput.uploadFile(path.resolve("tests/fixtures/sample-3page.pdf"));
				const num = pdf + ' input[aria-label="页码"]';
				await page.waitForFunction(sel => !!document.querySelector(sel)?.value, {timeout: 10000}, num);
				await page.$eval(num, el => { el.value="2"; el.dispatchEvent(new Event("change")); });
				await visible(pdf + ' [data-page-number="2"] canvas');
				await button("收起工具栏");
				await tab("小节计划");
				await visible(pane);
				await tab("PDF");
				await visible(pdf);
				assert.equal(await page.$eval(num, el => el.value), "2");
				await button("展开工具栏");
				await shot("02-reader");
				await click(map);
				await click('[data-testid="plan-popup"] [data-page-widget-pin]');
				await visible('[data-right-panel] [data-testid="plan-popup"]');
				await page.select('select[aria-label="切换计划"]', await page.$eval('select[aria-label="切换计划"]', el=>el.options[el.options.length-1].value));
				await click(node);
				await land("nine");
				const action = '[data-reading-key="nine-t0"]';
				await page.$eval(action, el => el.closest(".lh-transcript-action-entry").querySelector('[data-testid="lesson-actions"]').click());
				await visible('[role="dialog"][aria-label="讲解导航"]');
				await button("在目录中显示");
				await visible(outline);
				await tab("小节计划");
				await visible(pane);
				console.log("Workspace: original plan, pinned directory, PDF page 2, tabs, archived node and lesson menu OK");
			} else {
				await visible(outline + '[data-fixed]');
				await visible(pane);
				assert.match(await page.$eval(pane, el => el.innerText), /边界与能量/);
				await tab("PDF");
				await visible(pdf);
				await tab("小节计划");
				await button("查看原文");
				await land("sectionten");
				console.log("Workspace: restart restored the session tabs and original section plan");
			}
			assert.equal(fs.readFileSync(file,"utf8"), before);
			assert.deepEqual(writes, []);
			continue;
		}
		if (round === 2) {
			const { verifyLinks } = await import("./smoke-textbook-links.mjs");
			await verifyLinks({ page, out, file, writes, land, shot, click, button, dir, restart: true });
			if (evidence) {
				const { verifyEvidence } = await import("./smoke-evidence.mjs");
				await verifyEvidence({ page, out, file, writes, land, shot, click, dir, restart: true });
			}
			continue;
		}
		const history = '[data-reading-key="practice76-t0"]';
		const switchTo = async id => {
			await click('button[data-session-id="' + id + '"]');
			await page.waitForFunction(id => location.pathname.endsWith("/" + id), { timeout: 7000 }, id);
			await page.waitForSelector(dir);
		};
		const offset = () => page.$eval(history, el =>
			el.getBoundingClientRect().top - el.closest('[role="log"]').firstElementChild.getBoundingClientRect().top);
		const readMiddle = async () => {
			// Enter the old row and allow its deferred typesetting to finish.
			await page.$eval(history, el => el.scrollIntoView({ block: "center", behavior: "instant" }));
			await page.waitForSelector(history + " .katex", { timeout: 5000 });
			await delay(550);
			await page.$eval(history, el => {
				const main = el.closest('[role="log"]').firstElementChild;
				main.scrollTop += el.getBoundingClientRect().top - main.getBoundingClientRect().top + 480;
			});
		};
		const verifyReading = async stage => {
			await page.waitForSelector(history + " .katex", { timeout: 5000 });
			await delay(1050);
			const top = await offset();
			assert(Math.abs(top + 480) <= 4, stage + ": " + top);
			console.log(stage, Math.round(top));
		};
		if (round === 0) {
			assert(await page.$(history + " [data-pending-passage]"), "distant math is deferred");
			await page.keyboard.down("Control"); await page.keyboard.press("f"); await page.keyboard.up("Control");
			await page.waitForSelector('[data-testid=session-find] input', {timeout: 5000});
			await page.keyboard.sendCharacter("历史定位实验");
			await page.waitForFunction(() => document.querySelector('[data-testid=session-find-count]')?.textContent === "1/1", {timeout: 10000});
			await page.keyboard.press("Escape");
			await page.waitForSelector('[data-testid=session-find]', { hidden: true });
			await page.waitForSelector(history + " .katex");
			await readMiddle();
			await verifyReading("Before switching");
			await switchTo(other.id);
			const badge = '[data-testid=pdf-complete-badge]';
			await page.waitForSelector(badge);
			assert.equal(await page.$(badge + " .katex"), null, "no typesetting in the unopened summary");
			await click(badge + " summary");
			await page.waitForSelector(badge + " .katex", { visible: true, timeout: 5000 });
			await click(badge + " summary");
			await switchTo(chat.id);
			await verifyReading("After switching");
			assert.equal(fs.readFileSync(otherFile, "utf8"), otherBefore);
			assert.equal(fs.readFileSync(file, "utf8"), before);
			assert.deepEqual(writes, []);
			await shot("07-return");
			// A burst of sidebar selections must resolve to the final session.
			await page.evaluate(ids => {
				for (const id of ids) document.querySelector('button[data-session-id="' + id + '"]').click();
			}, [other.id, chat.id, other.id]);
			await page.waitForSelector(badge, { timeout: 6000 });
			await delay(250);
			assert.equal(new URL(page.url()).pathname, "/chat/" + other.id);
			assert.equal(await page.evaluate(() => document.querySelectorAll("[data-session-surface]").length), 1);
			await switchTo(chat.id);
			await verifyReading("After rapid switching");
			// Restore the bottom for the existing return-stack test.
			await page.evaluate(() => {
				const main = document.querySelector('[role=log]').firstElementChild;
				main.scrollTop = main.scrollHeight;
			});
			await delay(750);
		} else {
			await verifyReading("After Electron restart");
			await shot("08-restart");
		}
		await click(dir);
		await timed("outline", () => page.waitForSelector('aside[aria-label="学习目录"] [data-testid="outline-row"]'));
		const lecture = title => page.evaluate(t => {
			const row = Array.from(document.querySelectorAll('[data-testid="outline-row"]')).find(r => r.querySelector('[data-testid="section-title"]').textContent.trim() === t);
			row.querySelector('[data-testid="lesson-title"]').click();
		},title);
		if (round === 0) {
			await shot("01-outline");
			// Simulate the anchor arriving later than its session record.
			await page.evaluate(() => {
				const link = document.querySelector('[data-reading-key="nine-t0"]');
				link.removeAttribute("data-reading-key");
				setTimeout(() => link.setAttribute("data-reading-key", "nine-t0"), 400);
			});
			await lecture("9.1 基本原理");
			await land("nine");
			await shot("02-history");
			await click(dir);
			await lecture("9.2 时空度量的相对性");
			await land("interval");
			await click('[aria-label="返回跳转前位置"]');
			await land("nine");
			await click('[aria-label="返回跳转前位置"]');
			await page.waitForSelector(".lh-source-highlight", {timeout:5000});
			await delay(850);
			const restored = await page.$eval(".lh-source-highlight", e => e.dataset.readingKey);
			console.log("Back to initial reading position", restored);
			assert(restored && !["nine-t0", "interval-t0", "ten-t0"].includes(restored));
			await click(dir);
			await lecture("9.2 时空度量的相对性");
			await land("interval");
			await click('[aria-label="返回当前学习位置"]');
			await land("ten");
			assert.equal(fs.readFileSync(file,"utf8"),before);
			assert.deepEqual(writes, []);
			await click(dir);
			await button("编辑");
			await button("修改");
			const title = 'aside[aria-label="学习目录"] input[maxlength="300"]';
			await page.click(title,{clickCount:3});
			await page.keyboard.down("Control"); await page.keyboard.press("a"); await page.keyboard.up("Control");
			await page.keyboard.sendCharacter("9.1 两条基本原理");
			await button("保存");
			await until(() => JSON.parse(fs.readFileSync(file,"utf8")).learningOutline.rows[0].title === "9.1 两条基本原理");
			await click(dir);
			await page.waitForSelector(history);
			await readMiddle();
			await verifyReading("Before Electron restart");
			console.log("Edit persisted, restarting");
		} else {
			const saved = fs.readFileSync(file,"utf8");
			await lecture("9.1 两条基本原理");
			await land("nine");
			await click(map);
			await page.waitForSelector(node);
			await delay(500);
			assert.equal(await page.$eval('[data-testid="plan-node-later"]', e => !!e.closest("a")), false);
			await shot("03-current");
			await click(node);
			await land("ten");
			await click(map);
			const selector = '[aria-label="切换计划"]';
			await page.select(selector, await page.$eval(selector, el => el.options[1].value));
			await delay(500);
			await shot("04-archive");
			await click(node);
			await land("nine");
			assert.equal(fs.readFileSync(file,"utf8"),saved);
			assert.deepEqual(writes, []);
			console.log("No navigation writes");
			// Enter via an explicit source link while another reading point is saved.
			await page.goto(new URL("/chat/" + other.id, page.url()).href, {waitUntil:"domcontentloaded"});
			await page.goto(new URL("/chat/" + chat.id + "#message-interval", page.url()).href, {waitUntil:"domcontentloaded"});
			await land("interval");
			await page.waitForSelector('[data-reading-key="interval-t0"] .lh-prose', {timeout: 4000});
			await page.goto(new URL("/chat/" + chat.id, page.url()).href, {waitUntil:"domcontentloaded"});
			await page.reload({waitUntil:"domcontentloaded"});
			await page.waitForSelector(dir);
			await delay(1500);
			await click(dir);
			await lecture("9.1 两条基本原理");
			await land("nine");
			assert.deepEqual(writes, []);
			await click('button[aria-label="PDF 阅读器"]');
			const panel = "[data-session-plugin-panel] .pdf-reader";
			const input = await page.waitForSelector(panel + ' input[type="file"]', {timeout: 10000});
			await input.uploadFile(path.resolve("tests/fixtures/sample-3page.pdf"));
			const num = panel + ' input[aria-label="页码"]';
			await page.waitForFunction(sel=>!!document.querySelector(sel)?.value, {timeout:15000}, num);
			await page.$eval(num, e => { e.value="2";e.dispatchEvent(new Event("change")); });
			await page.waitForSelector(panel + ' [data-page-number="2"] canvas');
			await delay(650);
			const state = () => page.$eval(panel, e => [e.querySelector("input[type=number]").value,e.querySelector("select").selectedOptions[0].textContent, e.querySelector(".pdf-reader-scroller").clientHeight]);
			const expanded = await state();
			await shot("05-pdf");
			await button("收起工具栏");
			await delay(700);
			const compact = await state();
			await shot("06-reading");
			console.log("PDF", expanded, compact);
			assert.equal(expanded[0],"2");
			assert.deepEqual(compact.slice(0,2),expanded.slice(0,2));
			assert(compact[2] > expanded[2] + 50);
			await button("展开工具栏");
			await delay(450);
			assert.deepEqual(await state(), expanded);
			if (textbook) {
				const { verifyLinks } = await import("./smoke-textbook-links.mjs");
				await verifyLinks({ page, out, file, writes, land, shot, click, button, dir, restart: false });
				if (evidence) {
					const { verifyEvidence } = await import("./smoke-evidence.mjs");
					await verifyEvidence({ page, out, file, writes, land, shot, click, dir, restart: false });
				}
			}
		}
	} catch (err) {
		if (page) await page.screenshot({ path: path.join(out, "failure.png") }).catch(()=>{});
		throw err;
	} finally {
		await page?.close().catch(()=>{});
		browser?.disconnect();
		await Promise.race([exit, delay(7000,null,{ref:false})]);
		if (child.exitCode === null) child.kill();
	}
}
console.log("Navigation desktop smoke passed");
