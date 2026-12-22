/** node --import tsx scripts/bench-long-session.mjs <desktop.exe> <test-output> [1000 3000 5000] */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { connect } from "puppeteer-core";

const [, , binary, out, ...sizes] = process.argv;
const exe = path.resolve(binary);
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.resolve(out, "synthetic-"));
process.env.LH_DATA_DIR = path.join(profile, "data");
const { chatStore } = await import("../src/store/chats.ts");
const small = chatStore.createChat("参照课");
const sessions = (sizes.length ? sizes.map(Number) : [1000, 3000, 5000]).map(size => {
	assert(Number.isInteger(size) && size >= 200 && size % 2 === 0);
	const chat = chatStore.createChat("物理练习 " + size);
	const tree = { version: 1, nodes: [{ id: "first", title: "9.1 基本原理" }, { id: "last", title: "9.2 同时性" }],
		edges: [{ from: "first", to: "last" }] };
	chatStore.saveTree(chat.id, tree);
	const messages = [];
	const text = text => ({ type: "text", text });
	const push = item => messages.push({ timestamp: 1730000000000 + messages.length, id: "m" + messages.length, ...item });
	const say = (part, id) => push({ role: "assistant", ...(id ? { id } : {}), model: "test", api: "openai-completions", provider: "fixture",
		content: [part], stopReason: part.type === "text" ? "stop" : "toolUse",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
	function tool(name, args, details) {
		const id = "call" + messages.length;
		say({ type: "toolCall", name, id, arguments: args });
		push({ role: "toolResult", toolName: name, toolCallId: id, isError: false, content: [text("ok")], details: { ok: true, ...details } });
	}
	push({ role: "user", content: "先讲狭义相对论的基本原理。" });
	tool("probe_done", {}, {});
	tool("plan_init", { mermaid: "graph TD" }, { tree });
	tool("lesson_position", { nodeId: "first" }, { nodeId: "first" });
	say(text("## 9.1 基本原理\n\n先选择惯性参考系。"), "origin");
	const middle = 2 * Math.floor(size / 4);
	while (messages.length < size - 4) {
		const i = messages.length;
		push({ role: "user", content: "第 " + i + " 次练习，如何确定两个事件的先后？" });
		say(text((i === middle ? "历史定位实验\n\n" : "") + (process.env.LH_BENCH_STRESS ? "$\\alpha$ " : "") +
			"先明确**参考系**，再比较两地已经同步的时钟。两事件的时间坐标相等，才称它们在这个参考系中同时发生。\n\n" +
			"从 $E=mc^2$ 出发，检查量纲。第 " + i + " 组的速度取 $v=" + (i % 79 + 1) + "\\,\\mathrm{m/s}$。"), i === middle ? "needle" : undefined);
	}
	push({ role: "user", content: "继续" });
	tool("lesson_position", { nodeId: "last" }, { nodeId: "last" });
	say(text("## 9.2 同时性\n\n当前讲解 " + size), "end" + size);
	assert.equal(messages.length, size);
	chatStore.saveMessages(chat.id, messages);
	const file = path.join(profile, "data", "chats", chat.id + ".json");
	const before = fs.readFileSync(file, "utf8");
	assert.equal(JSON.parse(before).learningOutline.rows.length, 2);
	return { id: chat.id, size, file, before };
});

const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LH_|ELECTRON_RUN_AS_NODE|OPENAI_|ANTHROPIC_|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)/i.test(key)));
env.LH_UPDATE_FEED = "http://127.0.0.1:1/";
const child = spawn(exe, ["--user-data-dir=" + profile, "--remote-debugging-port=0",
	"--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-features=CalculateNativeWinOcclusion"],
	{ cwd: path.dirname(exe), env, windowsHide: true, stdio: "ignore" });
const exit = once(child, "exit");
let browser, page;
const wait = async fn => {
	for (let i = 0; i < 200; i++) {
		try { const value = await fn(); if (value) return value; } catch { /* booting */ }
		await delay(200);
	}
	throw Error("Desktop startup timeout");
};
try {
	const endpoint = await wait(async () => {
		const port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0];
		return (await fetch("http://127.0.0.1:" + port + "/json/version").then(r => r.json())).webSocketDebuggerUrl;
	});
	browser = await connect({ browserWSEndpoint: endpoint, defaultViewport: null, protocolTimeout: 45000 });
	page = await wait(async () => (await browser.pages()).find(p => p.url().startsWith("http://127.0.0.1:")));
	await page.bringToFront();
	const writes = [], errors = [];
	page.on("pageerror", error => errors.push(error.message.slice(0, 200)));
	page.on("request", req => {
		const url = new URL(req.url());
		if (req.method() !== "GET" && (url.pathname.startsWith("/api/chat") || url.pathname.includes("completions"))) writes.push(url.pathname);
	});
	await page.setViewport({ width: 1440, height: 900 });
	await page.goto(new URL("/chat/" + small.id, page.url()).href, { waitUntil: "domcontentloaded" });
	const cdp = await page.createCDPSession();
	const dir = "[data-testid=outline-chip]";
	await page.waitForSelector(dir);
	await delay(1000);
	const snapshot = async () => {
		await cdp.send("HeapProfiler.collectGarbage");
		const { JSHeapUsedSize } = await page.metrics();
		return { heapMiB: Math.round(JSHeapUsedSize / 1048576),
			...await page.evaluate(() => ({ elements: document.querySelectorAll("[role=log] *").length,
				rendered: document.querySelectorAll(".lh-source-passage .lh-prose").length })) };
	};
	const switchTo = async (id, end) => {
		const selector = 'button[data-session-id="' + id + '"]';
		await page.waitForSelector(selector);
		return page.evaluate((selector, id, end) => new Promise((resolve, reject) => {
			const start = performance.now();
			document.querySelector(selector).click();
			const frame = () => {
				if (location.pathname.endsWith("/" + id) && document.querySelector("[data-testid=outline-chip]") &&
					(end ? document.querySelector(end + " .lh-prose") : !document.querySelector("[data-reading-key]"))) {
					requestAnimationFrame(() => resolve(Math.round(performance.now() - start)));
				} else if (performance.now() - start > 30000) reject(Error("switch timeout"));
				else requestAnimationFrame(frame);
			};
			frame();
		}), selector, id, end);
	};
	const timed = async fn => {
		const start = performance.now();
		await fn();
		await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
		return Math.round(performance.now() - start);
	};
	for (const { id, size, file, before } of sessions) {
		const end = '[data-reading-key="end' + size + '-t0"]';
		const row = { size, firstMs: await switchTo(id, end) };
		await delay(650);
		await switchTo(small.id);
		await delay(400);
		row.returnMs = await switchTo(id, end);
		await delay(800);
		row.initial = await snapshot();
		console.log("switch", row);
		row.openMs = await timed(async () => {
			await page.keyboard.down("Control"); await page.keyboard.press("f"); await page.keyboard.up("Control");
			await page.waitForSelector("[data-testid=session-find] input");
		});
		row.findMs = await timed(async () => {
			await page.keyboard.sendCharacter("历史定位实验");
			await page.waitForFunction(() => document.querySelector("[data-testid=session-find-count]")?.textContent === "1/1" &&
				document.querySelector('[data-reading-key="needle-t0"] .katex'), { timeout: 90000 });
		});
		await delay(700);
		const top = await page.$eval('[data-reading-key="needle-t0"]', e => e.getBoundingClientRect().top);
		assert(top > 0 && top < 800, "Search target top " + top);
		await page.keyboard.press("Escape");
		await page.waitForSelector("[data-testid=session-find]", { hidden: true });
		row.afterFind = await snapshot();
		console.log("find", size, row.openMs, row.findMs, row.afterFind);
		if (process.env.LH_BENCH_STRESS) {
			const openFind = async () => {
				await page.keyboard.down("Control"); await page.keyboard.press("f"); await page.keyboard.up("Control");
				await page.waitForSelector("[data-testid=session-find] input");
				await page.keyboard.down("Control"); await page.keyboard.press("a"); await page.keyboard.up("Control");
			};
			const expectCount = async count => {
				try {
					await page.waitForFunction(count => document.querySelector("[data-testid=session-find-count]")?.textContent === count,
						{ timeout: 6500 }, count);
				} catch (error) {
					console.log("Expected", count, "observed", await page.evaluate(() => ({
						value: document.querySelector("[data-testid=session-find] input").value,
						count: document.querySelector("[data-testid=session-find-count]").textContent,
						unexpected: [...CSS.highlights.get("lh-session-find")].filter(r => !r.startContainer.parentElement.closest(".katex"))
							.slice(0, 5).map(r => r.startContainer.textContent.slice(0, 80)),
					})));
					throw error;
				}
			};
			const total = (size - 12) / 2;
			await openFind();
			row.frequentMs = await timed(async () => {
				await page.keyboard.sendCharacter("明确参考系");
				await expectCount("1/" + total);
			});
			console.log("frequent", row.frequentMs);
			await page.keyboard.press("Enter");
			await expectCount("2/" + total);
			for (let i = 0; i < 2; i++) {
				await page.keyboard.down("Shift"); await page.keyboard.press("Enter"); await page.keyboard.up("Shift");
			}
			await expectCount(total + "/" + total);
			await delay(450);
			const active = await page.evaluate(() => {
				const range = [...CSS.highlights.get("lh-session-find-active")][0];
				return [range.toString(), range.getBoundingClientRect().top];
			});
			assert.equal(active[0], "明确参考系");
			assert(active[1] >= 0 && active[1] < 800, "wrapped match at " + active[1]);
			// Interrupt a broad query while its index is being prepared.
			await openFind();
			await page.keyboard.sendCharacter("mc");
			await page.keyboard.down("Control"); await page.keyboard.press("a"); await page.keyboard.up("Control");
			await page.keyboard.sendCharacter("历史定位实验");
			await expectCount("1/1");
			await delay(320);
			await expectCount("1/1");
			assert.equal(await page.evaluate(() => [...CSS.highlights.get("lh-session-find-active")][0]?.toString()), "历史定位实验");
			await openFind();
			await page.keyboard.sendCharacter("α");
			await expectCount("1/" + total);
			assert(await page.evaluate(() => !![...CSS.highlights.get("lh-session-find-active")][0]?.startContainer.parentElement.closest(".katex")));
			await page.keyboard.press("Escape");
			await page.waitForSelector("[data-testid=session-find]", { hidden: true });
			// Traverse distant windows, including the same window twice, to
			// exercise reclamation, position estimates and revisit behavior.
			for (const ratio of [0.42, 0.06, 0.8, 0.25, 0.75, 0.61, 0.92, 0.31, 0.42]) {
				const key = "m" + (2 * Math.floor(size * ratio / 2) + 1) + "-t0";
				const selector = '[data-reading-key="' + key + '"]';
				await page.$eval(selector, e => e.scrollIntoView({ block: "center", behavior: "instant" }));
				await page.waitForSelector(selector + " .katex", { timeout: 4000 });
				await delay(240);
			}
			row.afterScroll = await snapshot();
			console.log("stress", row.frequentMs, row.afterScroll);
			assert(row.afterScroll.rendered < 70, "visited content should be reclaimed");
			const capture = () => page.evaluate(() => {
				const main = document.querySelector("[role=log]").firstElementChild;
				const rect = main.getBoundingClientRect();
				const first = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 12).closest("[data-reading-key]");
				return first && [first.dataset.readingKey, Math.round(first.getBoundingClientRect().top - rect.top)];
			});
			await delay(500);
			const saved = await capture();
			assert(saved, "top reading anchor");
			await switchTo(small.id);
			await delay(400);
			await switchTo(id, end);
			await delay(1000);
			const restored = await capture();
			console.log("5000-message reading position", saved, restored);
			assert(restored && restored[0] === saved[0] && Math.abs(restored[1] - saved[1]) <= 4);
		}
		row.jumpMs = await timed(async () => {
			await page.click(dir);
			await page.waitForSelector('[data-testid="outline-row"]');
			await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="outline-row"]'))
				.find(row => row.querySelector('[data-testid="section-title"]').textContent.trim() === "9.1 基本原理")
				.querySelector('[data-testid="lesson-title"]').click());
			await page.waitForSelector('[data-reading-key="origin-t0"].lh-source-highlight .lh-prose');
		});
		await delay(800);
		const origin = await page.$eval('[data-reading-key="origin-t0"]', el => el.getBoundingClientRect().top);
		assert(origin > 0 && origin < 320, "Directory target top " + origin);
		console.log("jump", size, row.jumpMs, origin);
		await page.click('button[aria-label="PDF 阅读器"]');
		const panel = "[data-session-plugin-panel] .pdf-reader";
		const input = await page.waitForSelector(panel + ' input[type="file"]');
		await input.uploadFile(path.resolve("tests/fixtures/sample-3page.pdf"));
		await page.waitForSelector(panel + ' [data-page-number="1"] canvas');
		await delay(600);
		row.pdfMs = await timed(async () => {
			await page.evaluate(() => Array.from(document.querySelectorAll("button")).find(b => b.textContent.trim() === "收起工具栏").click());
			await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some(b => b.textContent.trim() === "展开工具栏"));
		});
		assert.equal(fs.readFileSync(file, "utf8") === before, true);
		assert.deepEqual(writes, []);
		assert.deepEqual(errors, []);
		fs.appendFileSync(path.resolve(out, "results.jsonl"), JSON.stringify(row) + "\n");
		console.log(JSON.stringify(row));
		await switchTo(small.id);
		await delay(500);
	}
} finally {
	await page?.close().catch(() => {});
	browser?.disconnect();
	await Promise.race([exit, delay(7000, null, { ref: false })]);
	if (child.exitCode === null) child.kill();
}
