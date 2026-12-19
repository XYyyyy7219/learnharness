/** LH_TEXTBOOK_TEST=1 adds this test to smoke-navigation.mjs, sharing its two-plan chat. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { makePdf } from "../plugins/pdf-reader/tests/fixtures.mjs";

export async function verifyLinks({ page, out, file, writes, land, shot, click, button, dir, restart }) {
	page.setDefaultTimeout(9500);
	const book = path.join(out, "教材", "力学.pdf"), wrong = path.join(out, "同名", "力学.pdf");
	if (!restart) {
		makePdf(book, 513, { text: "Mechanics" });
		makePdf(wrong, 513, { text: "Other edition" });
	}
	const original = fs.readFileSync(book);
	const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
	const before = read();
	const panel = '[data-session-plugin-panel-expanded] .pdf-reader';
	const number = panel + ' input[aria-label="页码"]';
	const lessons = '[data-testid="page-lessons"]';
	const chip = '[data-testid="textbook-page"]';
	const ready = async n => {
		await page.waitForFunction((selector, n) => document.querySelector(selector)?.value === String(n), {}, number, n);
		await page.waitForSelector(panel + ' .page[data-page-number="' + n + '"] canvas', { visible: true });
		await delay(280);
	};
	const upload = async (name, n) => {
		const input = await page.waitForSelector(panel + ' input[type="file"]');
		await input.uploadFile(name);
		await ready(n);
	};
	const go = async n => {
		await page.$eval(number, (e, n) => { e.value = n; e.dispatchEvent(new Event("change")); }, n);
		await ready(n);
	};
	const choose = async (selector, title) => {
		await page.waitForFunction((s, t) => Array.from(document.querySelectorAll(s)).some(b => b.textContent.includes(t) && !b.disabled && b.offsetWidth), {}, selector, title);
		await page.evaluate((s, t) => Array.from(document.querySelectorAll(s)).find(b => b.textContent.includes(t) && !b.disabled && b.offsetWidth).click(), selector, title);
	};
	const count = n => page.waitForFunction((s, n) => document.querySelector(s + " strong") &&
		document.querySelectorAll(s + ' [data-testid="linked-lesson"]').length === n, {}, lessons, n);
	const link = async (title, n) => {
		await button("关联已有讲解");
		await choose(lessons + " button", title);
		await count(n);
		await page.waitForSelector(lessons + " input", { hidden: true });
	};
	const logs = [];
	page.on("pageerror", e => logs.push(e.message));
	if (!restart) {
		await upload(book, 1);
		await go(401);
		await button("书页");
		await page.type('input[aria-label="当前教材页码"]', "392");
		await button("应用");
		await button("本页讲解");
		await count(0);
		await link("9.1 两条基本原理", 1);
		await link("10.1 热力学系统", 2);
		await shot("09-page-lessons");
		assert.match(await page.$eval(lessons, el => el.textContent), /书页 392/);
		await go(402);
		await count(0);
		await link("9.2 时空度量", 1);
		assert.equal(writes.length, 3);
		assert(writes.every(url => url.endsWith("/outline")));
		writes.length = 0;
		await button("返回目录");
		await page.waitForSelector(chip);
		await shot("10-outline-pages");
		await choose(chip, "PDF 401");
		await ready(401);
		await button("本页讲解");
		await count(2);
		await choose(lessons + " button", "9.1 两条");
		await land("nine");
		await click('[aria-label="返回当前学习位置"]');
		await land("ten");
		await click('[data-session-plugin-panel] [aria-label="关闭侧栏"]');
		await page.waitForSelector(panel, { hidden: true });
		await click(dir);
		await choose(chip, "PDF 402");
		await ready(402);
		assert.deepEqual(writes, []);
		fs.copyFileSync(file, path.join(out, "linked-chat.json"));
		console.log("Attached three destinations, navigated both ways and reopened the panel");
	} else {
		await click(dir);
		await choose(chip, "PDF 401");
		await page.waitForFunction(s => document.querySelector(s + " .pdf-reader-notice")?.textContent.includes("原始 PDF"), {}, panel);
		await shot("11-pick-original");
		await upload(wrong, 1);
		assert.match(await page.$eval(panel + " .pdf-reader-notice", el => el.textContent), /文件标识不匹配/);
		await button("取消待定位");
		assert.equal(await page.$eval(number, el => el.value), "1");
		await button("本页讲解");
		await count(0);
		await go(401);
		await count(0);
		await button("返回目录");
		await choose(chip, "PDF 401");
		await upload(book, 401);
		await button("本页讲解");
		await count(2);
		await choose(lessons + " button", "10.1 热力学系统");
		await land("ten");
		await button("本页讲解");
		await choose(lessons + " button", "9.1 两条");
		await land("nine");
		await click('[aria-label="返回跳转前位置"]');
		await land("ten");
		assert.deepEqual(read(), before);
		assert.deepEqual(writes, []);
		await button("本页讲解");
		await button("解除");
		await button("确认解除");
		await count(1);
		assert.equal(writes.length, 1);
		assert.match(writes[0], /\/outline$/);
		assert.equal(read().learningOutline.rows[0].links[0].pages.length, 0);
		assert.equal(read().learningOutline.rows[2].links[0].pages[0].page, 401);
		await shot("12-unlinked");
		console.log("Restart, wrong same-name edition, multiple lessons, back stack, unlink passed");
	}
	assert.deepEqual(read(), { ...before, learningOutline: read().learningOutline });
	assert.deepEqual(fs.readFileSync(book), original);
	assert.deepEqual(logs, []);
}
