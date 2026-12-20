/** Run with LH_EVIDENCE_TEST=1 via smoke-navigation.mjs. */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyEvidence({ page, file, out, writes, shot, land, click, dir, restart }) {
	const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
	const before = read();
	writes.length = 0;
	if (await page.$('aside[aria-label="学习目录"]')) await click('[aria-label="关闭目录"]');
	if (await page.$('[data-session-plugin-panel]')) await click('[data-session-plugin-panel] [aria-label="关闭侧栏"]');
	const panel = 'aside[aria-label="学习证据"]';
	const section = panel + ' [data-testid=evidence-section]';
	const B = panel + ' [data-evidence-axis=B]';
	const open = async () => {
		await click(dir);
		await click('[data-testid=evidence-chip]');
		await page.waitForSelector(section);
		assert.equal(await page.$$eval(section, els => els.length), 3);
	};
	const pick = async (name, scope = panel) => {
		const query = scope + " button";
		await page.waitForFunction((sel, name) => [...document.querySelectorAll(sel)].some(b =>
			b.textContent.includes(name) && b.offsetWidth && !b.disabled), {}, query, name);
		await page.evaluate((sel, name) => [...document.querySelectorAll(sel)].find(b =>
			b.textContent.includes(name) && b.offsetWidth && !b.disabled).click(), query, name);
	};
	const waitText = (scope, text) => page.waitForFunction((s, t) => document.querySelector(s)?.textContent.includes(t), {}, scope, text);
	const located = async prefix => {
		await page.waitForFunction(p => [...document.querySelectorAll(".lh-source-highlight")].some(el => el.dataset.readingKey?.startsWith(p)), {}, prefix);
		await delay(850);
		const top = await page.$eval(".lh-source-highlight", el => el.getBoundingClientRect().top);
		assert(top > 0 && top < 300, "Target not visible at " + top);
	};
	await open();
	if (!restart) {
		await page.click(panel + " summary");
		await waitText(panel, "9.3 时空变换");
		await shot("13-evidence-overview");
		await pick("10.1 热力学系统");
		assert.equal(await page.$$eval(panel + " [data-evidence-axis]", els => els.filter(e => e.textContent.includes("尚未验证")).length), 3);
		await pick("全部小节");
		await pick("9.1 两条");
		await pick("选择正确");
		await located("answer:");
		await shot("14-check");
		await open();
		await pick("9.2 时空度量");
		await pick("教师原文", B);
		await land("evidence-review");
		await open();
		await pick("9.2 时空度量");
		await pick("关联作答", B);
		await page.type(panel + ' input[aria-label="查找我的作答"]', "光钟的镜间距");
		await pick("光钟的镜间距");
		await page.select(panel + " select", "提示后完成");
		assert.deepEqual(writes, []);
		assert.deepEqual(read(), before);
		await shot("15-associate");
		await pick("确认关联");
		await waitText(B, "查看原作答");
		assert.deepEqual(writes, ["/api/chats/" + before.id + "/outline"]);
		assert.deepEqual(read(), { ...before, learningOutline: read().learningOutline });
		fs.copyFileSync(file, path.join(out, "evidence-chat.json"));
		console.log("Feedback, question card, honest unknowns, manual link and learner-only query passed");
	} else {
		await pick("9.2 时空度量");
		await waitText(B, "个人标记 · 提示后完成");
		await shot("16-evidence-restart");
		await pick("查看原作答", B);
		await located("user:derivation");
		await shot("17-original");
		await click('[aria-label="返回当前学习位置"]');
		await land("ten");
		assert.deepEqual(read(), before);
		assert.deepEqual(writes, []);
		await open();
		await pick("9.2 时空度量");
		await pick("修改", B);
		await page.select(B + " select", "H1");
		await waitText(B, "个人标记 · H1");
		assert.deepEqual(writes, ["/api/chats/" + before.id + "/outline"]);
		assert.equal(read().learningOutline.rows[1].links[0].evidence[0].support, "H1");
		writes.length = 0;
		await pick("解除", B);
		await pick("确认解除", B);
		await page.waitForFunction(s => !document.querySelector(s)?.textContent.includes("查看原作答"), {}, B);
		assert.deepEqual(writes, ["/api/chats/" + before.id + "/outline"]);
		assert.equal(read().learningOutline.rows[1].links[0].evidence.length, 0);
		assert.deepEqual(read(), { ...before, learningOutline: read().learningOutline });
		console.log("Restart, learner jump and return, unlink without changing grading or messages passed");
	}
}
