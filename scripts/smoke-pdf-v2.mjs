/** node --import tsx scripts/smoke-pdf-v2.mjs <preview.exe> <output> */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { connect } from "puppeteer-core";
import { makePdf } from "../plugins/pdf-reader/tests/fixtures.mjs";

const exe = path.resolve(process.argv[2]), out = path.resolve(process.argv[3]);
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(out, "profile-"));
process.env.LH_DATA_DIR = path.join(profile, "data");
// An existing community copy takes priority over the default bundled reader.
// Exercise that upgrade layout without reading or executing a user's plugins.
const communityReader = process.env.LH_COMMUNITY_READER_TEST === "1";
const readerRoot = path.join(profile, "data", "plugins", "pdf-reader");
if (communityReader) {
	const bundled = path.join(path.dirname(exe), "resources", "server", "standalone", "core-plugins", "pdf-reader");
	fs.cpSync(bundled, path.join(readerRoot, "dist"), { recursive: true });
	fs.writeFileSync(path.join(profile, "data", "plugins-state.json"), JSON.stringify({
		version: 1, enabled: { "pdf-reader": true }, communityEnabled: true, catalog: {},
	}));
}
const { chatStore } = await import("../src/store/chats.ts");
const lesson = chatStore.createChat("力学 · 教材阅读实验");
const other = chatStore.createChat("电磁学 · 对照课");
const book = path.join(out, "示例教材", "力学.pdf"), scan = path.join(out, "扫描", "力学.pdf");
makePdf(book, 513);
makePdf(scan, 3, { scanned: true });
const files = [book, scan, ...[lesson, other].map(chat => path.join(profile, "data", "chats", chat.id + ".json"))];
const initial = files.map(file => fs.readFileSync(file));
console.log("Temporary profile", profile);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LH_|ELECTRON_RUN_AS_NODE|OPENAI_|ANTHROPIC_|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)/i.test(key)));
env.LH_UPDATE_FEED = "http://127.0.0.1:1/";
const wait = async fn => {
	for (let i = 0; i < 160; i++) {
		try { const result = await fn(); if (result) return result; } catch { /* boot */ }
		await delay(250);
	}
	throw Error("Desktop startup timeout");
};
let savedTop, boundaryTop;
async function verifySubmit(page, open, load, capture, action) {
	const delivered = [];
	const server = createServer(async (req, res) => {
		const model = "pdf-v2-fixture";
		if (req.url === "/v1/models") {
			res.writeHead(200, { "Content-Type": "application/json" });
			return res.end(JSON.stringify({ data: [{ id: model, object: "model" }] }));
		}
		if (req.url !== "/v1/chat/completions") { res.writeHead(404); return res.end(); }
		const parts = [];
		for await (const part of req) parts.push(part);
		const body = JSON.parse(Buffer.concat(parts).toString());
		const content = body.messages.filter(m => m.role === "user").at(-1)?.content;
		if (Array.isArray(content)) delivered.push(...content.filter(p => p.type === "image_url"));
		const chunk = (delta, finish_reason) => JSON.stringify({ id: "pdf-mock", object: "chat.completion.chunk",
			created: 1, model, choices: [{ index: 0, delta, finish_reason }] });
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.end("data: " + chunk({ role: "assistant", content: "PDF mock received" }, null) +
			"\n\ndata: " + chunk({}, "stop") + "\n\ndata: [DONE]\n\n");
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	try {
		const id = await page.evaluate(async baseUrl => {
			async function write(url, method, body, headers = {}) {
				const r = await fetch(url, { method, body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
				if (!r.ok) throw Error(url + " " + r.status + " " + (await r.text()).slice(0, 160));
				return r.json();
			}
			const model = { provider: "custom", id: "pdf-v2-fixture" };
			const settings = await fetch("/api/custom-provider");
			await write("/api/custom-provider", "POST", { baseUrl, authMode: "keyless", manualModels: [model.id] },
				{ "if-match": settings.headers.get("etag") });
			await write("/api/settings/models", "PUT", { strong: { model }, cheap: { model }, vision: { model } });
			return (await write("/api/chats", "POST", { kind: "practice", title: "选区提问测试" })).id;
		}, "http://127.0.0.1:" + server.address().port + "/v1");
		await page.goto(new URL("/chat/" + id, page.url()).href, { waitUntil: "domcontentloaded" });
		const field = '[data-testid="composer"] [contenteditable="true"]';
		await page.waitForSelector(field);
		await page.type(field, "Explain this figure.");
		await open();
		assert.equal(await page.evaluate(() => Array.from(document.querySelectorAll(".pdf-reader button"))
			.some(b => b.offsetWidth && b.textContent === "本页讲解")), false);
		await load(scan, 1);
		await capture(1, true);
		await action("加入提问");
		await page.waitForSelector('[data-testid="pending-images"] img');
		assert.equal(await page.$eval(field, el => el.textContent), "Explain this figure.");
		assert.equal(delivered.length, 0);
		await page.click('[data-testid="composer"] button[aria-label="发送"]');
		await page.waitForFunction(() => document.body.innerText.includes("PDF mock received"), { timeout: 15000 });
		assert.equal(delivered.length, 1);
		assert.match(delivered[0].image_url.url, /^data:image\/(png|jpeg|webp);base64,/);
		await page.waitForSelector('[data-testid="pending-images"]', { hidden: true });
		console.log("Practice: preserved draft, one image delivered to loopback mock after explicit send");
	} finally {
		server.close();
	}
}
for (const round of [0, 1]) {
	const child = spawn(exe, ["--user-data-dir=" + profile, "--remote-debugging-port=0"],
		{ cwd: path.dirname(exe), env, windowsHide: true, stdio: "ignore" });
	const exit = once(child, "exit");
	let browser, page;
	try {
		const endpoint = await wait(async () => {
			const port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0];
			return (await fetch("http://127.0.0.1:" + port + "/json/version").then(r => r.json())).webSocketDebuggerUrl;
		});
		browser = await connect({ browserWSEndpoint: endpoint, defaultViewport: null });
		page = await wait(async () => (await browser.pages()).find(p => p.url().startsWith("http://127.0.0.1:")));
		page.setDefaultTimeout(7000);
		const errors = [], writes = [];
		page.on("pageerror", e => { console.log("renderer", e.message.slice(0, 200)); errors.push(e.message); });
		page.on("request", req => {
			const url = new URL(req.url());
			if (req.method() !== "GET" && (url.pathname.startsWith("/api/chat") || url.pathname.includes("completions"))) writes.push(url.pathname);
		});
		await page.setViewport({ width: 1550, height: 955 });
		await page.goto(new URL("/chat/" + lesson.id, page.url()).href, { waitUntil: "domcontentloaded" });
		const panel = "[data-session-plugin-panel] .pdf-reader";
		const num = panel + ' input[aria-label="页码"]';
		const layout = panel + ' select[aria-label="阅读布局"]';
		const view = ".pdf-reader-scroller";
		const surface = n => '.pdf-reader .page[data-page-number="' + n + '"] .canvasWrapper';
		const shot = name => page.screenshot({ path: path.join(out, name + ".png") });
		const action = async label => {
			await page.waitForFunction(label => Array.from(document.querySelectorAll("[data-session-plugin-panel] button"))
				.some(b => b.textContent.trim() === label && b.offsetWidth && !b.disabled), {}, label);
			await page.evaluate(label => Array.from(document.querySelectorAll("[data-session-plugin-panel] button"))
				.find(b => b.textContent.trim() === label && b.offsetWidth && !b.disabled).click(), label);
		};
		const open = async () => {
			await page.waitForSelector('button[aria-label="PDF 阅读器"]');
			await delay(400);
			if (!(await page.$(panel))) await page.click('button[aria-label="PDF 阅读器"]');
			await page.waitForSelector(layout, { visible: true });
		};
		const ready = async n => {
			await page.waitForFunction((sel, n) => document.querySelector(sel)?.value === String(n), {}, num, n);
			await page.waitForSelector(surface(n) + " canvas", { visible: true });
			await delay(500);
		};
		const load = async (file, n) => {
			const field = await page.waitForSelector(panel + ' input[type="file"]');
			await field.uploadFile(file);
			await ready(n);
		};
		const goto = async n => {
			await page.$eval(num, (el, n) => { el.value = n; el.dispatchEvent(new Event("change")); }, n);
			await ready(n);
		};
		const switchChat = async id => {
			await page.click('button[data-session-id="' + id + '"]');
			await page.waitForFunction(id => location.pathname.endsWith("/" + id), {}, id);
			await delay(500);
		};
		const offset = () => page.$eval(surface(401), e => Math.round(e.getBoundingClientRect().top - e.closest(".pdf-reader-scroller").getBoundingClientRect().top));
		const capture = async (n, scanned = false) => {
			await action("框选");
			const box = await page.$eval(surface(n), e => {
				const r = e.getBoundingClientRect();
				return [r.x, r.y, r.width, r.height];
			});
			const [x, y, w, h] = box;
			await page.mouse.move(x + w * .07, y + h * (scanned ? .48 : .03));
			await page.mouse.down();
			await page.mouse.move(x + w * .72, y + h * (scanned ? .59 : .14), { steps: 8 });
			await page.mouse.up();
			await page.waitForSelector(".pdf-reader-sheet:not([hidden]) button.pdf-reader-primary:not(:disabled)");
			const nonwhite = await page.$eval(".pdf-reader-media canvas", canvas => {
				const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
				return data.some((v, i) => i % 4 !== 3 && v < 180);
			});
			assert(nonwhite, "crop includes actual PDF pixels");
		};
		await open();
		if (!round) {
			await load(book, 1);
			assert.equal(await page.$(".pdf-reader-tab"), null);
			await page.select(layout, "spread");
			await page.waitForSelector(".pdf-reader .spread .page:nth-child(2) canvas");
			await delay(600);
			await shot("01-spread");
			await action("下一页");
			await ready(3);
			await action("上一页");
			await ready(1);
			await page.select(layout, "single");
			await goto(401);
			assert.equal(await page.$$eval(".pdf-reader .page", a => a.length), 1);
			await page.select(layout, "continuous");
			await goto(401);
			await action("书页");
			await page.type('input[aria-label="当前教材页码"]', "392");
			await action("应用");
			await goto(402);
			assert(await page.evaluate(() => document.querySelector(".pdf-reader").textContent.includes("书页 393")));
			await goto(401);
			await capture(401);
			await shot("02-crop");
			await action("加入提问");
			await page.waitForSelector('[data-testid="pending-images"] img', { visible: true });
			await shot("03-draft");
			await page.click('[data-testid="pending-images"] button[aria-label^="Remove"]');
			await page.waitForSelector('[data-testid="pending-images"]', { hidden: true });
			console.log("Layouts, printed page 401/392, crop into removable native draft");
			await capture(401);
			await page.type(".pdf-reader-card textarea", "核对公式和量纲");
			await action("保存高亮");
			await page.waitForSelector(".pdf-reader-highlight");
			await page.waitForSelector('.pdf-reader .page[data-page-number="401"] .textLayer span');
			await page.$eval(surface(401), el => {
				const range = document.createRange();
				range.selectNodeContents(el.closest(".page").querySelector(".textLayer span"));
				document.getSelection().removeAllRanges();
				document.getSelection().addRange(range);
			});
			await action("高亮");
			await page.type(".pdf-reader-card textarea", "核对原文");
			await action("保存高亮");
			await action("批注 2");
			await shot("04-notes");
			await action("编辑");
			await page.type(".pdf-reader-card textarea", "，再推导");
			await action("保存修改");
			await page.waitForSelector(".pdf-reader-sheet", { hidden: true });
			await goto(5);
			await action("批注 2");
			await page.click(".pdf-reader-mark-item button");
			await ready(401);
			await action("放大");
			await delay(650);
			await page.waitForSelector(surface(401) + " .pdf-reader-highlight");
			await action("收起工具栏");
			await delay(300);
			await shot("05-reading");
			await action("展开工具栏");
			await page.select(panel + ' select[aria-label="缩放方式"]', "page-width");
			await goto(401);
			await page.$eval(view, e => { e.scrollTop += 136; });
			await delay(650);
			savedTop = await offset();
			assert(savedTop < -95, String(savedTop));
			await switchChat(other.id);
			await open();
			await load(book, 1);
			assert.equal(await page.$(".pdf-reader-highlight"), null);
			// The first visible PDF page is 400 but most of the viewport is 401.
			await goto(401);
			await page.$eval(view, e => { e.scrollTop -= 94; });
			await delay(650);
			boundaryTop = await offset();
			assert(boundaryTop > 75 && boundaryTop < 115);
			assert.equal(await page.$eval(num, e => e.value), "401");
			await switchChat(lesson.id);
			await open();
			await ready(401);
			const again = await offset();
			console.log("Switch offset", savedTop, again);
			assert(Math.abs(again - savedTop) < 5);
			await load(scan, 1);
			assert.equal(await page.$(".pdf-reader-highlight"), null);
			await capture(1, true);
			await action("取消");
			assert.equal(await page.$('[data-testid="pending-images"]'), null);
			await page.click(".pdf-reader-tab:first-child button:first-child");
			await ready(401);
			await delay(600);
			console.log("Same-name scanned PDF, annotation isolation, switch back");
		} else {
			await load(book, 401);
			const restored = await offset();
			console.log("Restart offset", savedTop, restored);
			assert(Math.abs(restored - savedTop) < 5);
			await action("批注 2");
			assert.match(await page.$eval(".pdf-reader-list", el => el.textContent), /再推导/);
			await action("编辑"); await action("删除"); await action("确认删除");
			await action("批注 1");
			await shot("06-restart");
			console.log("Annotations persisted, edited and removed");
			await switchChat(other.id);
			await open();
			await load(book, 401);
			const boundaryRestored = await offset();
			console.log("Restart across page break", boundaryTop, boundaryRestored);
			assert(Math.abs(boundaryTop - boundaryRestored) < 5);
			await action("框选");
			await page.keyboard.press("Escape");
			assert.equal(await page.$(".pdf-reader.is-selecting"), null);
			await page.click('.pdf-reader-tools button[aria-label="关闭 力学.pdf"]');
			await page.waitForFunction(() => document.querySelector(".pdf-reader-filename")?.textContent === "");
		}
		assert.deepEqual(errors, []);
		assert.deepEqual(writes, []);
		for (const [i, file] of files.entries()) assert(fs.readFileSync(file).equals(initial[i]), "source changed: " + file);
		if (round === 1) await verifySubmit(page, open, load, capture, action);
		assert.deepEqual(errors, []);
	} catch (e) {
		if (page) {
			console.log(await page.evaluate(() => document.querySelector(".pdf-reader")?.innerText.slice(0, 450)).catch(() => null));
			await page.screenshot({ path: path.join(out, "failure.png") }).catch(() => {});
		}
		throw e;
	} finally {
		await page?.close().catch(() => {});
		browser?.disconnect();
		await Promise.race([exit, delay(7000, null, { ref: false })]);
		if (child.exitCode === null) child.kill();
	}
}
if (communityReader) {
	assert(fs.existsSync(path.join(readerRoot, "data", "positions")));
	assert(!fs.existsSync(path.join(profile, "data", "core-plugin-data", "pdf-reader", "positions")));
	console.log("Community PDF Reader used its original data directory");
}
console.log("PDF V2 desktop smoke passed, zero browsing writes, original files unchanged");
