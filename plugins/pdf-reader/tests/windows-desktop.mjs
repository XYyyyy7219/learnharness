import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { makePdf } from "./fixtures.mjs";
import { installPluginLocal } from "../scripts/install-plugin-local.mjs";

const [checkout, exe, qa, copiedData, actualTextbook] = process.argv.slice(2).map(value => path.resolve(value));
assert.equal(path.basename(qa), ".pdf-reader-qa");
assert.ok(exe.includes("Side Panel Preview"), "run only the isolated Windows preview");
const require = createRequire(path.join(checkout, "package.json"));
const { connect } = require("puppeteer-core");
const profile = fs.mkdtempSync(path.join(qa, "electron-profile-"));
const data = path.join(profile, "data");
fs.cpSync(copiedData, data, { recursive: true, force: false, errorOnExist: true });
const pluginPath = path.join(data, "plugins", "pdf-reader");
const pluginsDirectory = path.dirname(pluginPath);
fs.mkdirSync(pluginsDirectory, { recursive: true });
installPluginLocal({ project: path.join(import.meta.dirname, ".."), pluginsDirectory });
const probeDist = path.join(data, "plugins", "panel-probe", "dist");
fs.mkdirSync(probeDist, { recursive: true });
fs.writeFileSync(path.join(probeDist, "manifest.json"), JSON.stringify({
  id: "panel-probe", name: "Panel Probe", version: "1.0.0", apiVersion: 1, minAppVersion: "0.8.0", main: "main.js",
}));
fs.writeFileSync(path.join(probeDist, "main.js"), `
export function activate(ctx) {
  ctx.cleanup(ctx.registerAction({ id: "probe", name: "测试侧栏", run(context) {
    if (context.surface !== "session") return;
    ctx.ui.openSessionSidePanel(context.surfaceTarget, { title: "测试侧栏", content(container) {
      const field = document.createElement("input"); field.name = "panel-probe";
      container.append(field);
    } }, { signal: ctx.signal });
  } }));
  ctx.cleanup(ctx.placeAction({ id: "panel-probe-top", actionId: "probe", location: "top-bar", sessions: ["teaching", "practice"] }));
}
`);
const state = path.join(data, "plugins-state.json");
fs.writeFileSync(state, JSON.stringify({ version: 1, enabled: { "pdf-reader": true, "panel-probe": true }, communityEnabled: true }));
const syllabus = path.join(qa, "中文路径", "波动物理教材.pdf");
const scanned = path.join(qa, "中文路径", "扫描版.pdf");
const other = path.join(qa, "同名测试", path.basename(syllabus));
makePdf(syllabus, 304);
makePdf(scanned, 3, { scanned: true });
makePdf(other, 4, { text: "Different book" });
const chats = fs.readdirSync(path.join(data, "chats")).filter(file => file.endsWith(".json"));
assert.ok(chats.length >= 2, "expected at least two copied sessions");
const records = chats.map(file => {
  const bytes = fs.readFileSync(path.join(data, "chats", file));
  return { file, id: JSON.parse(bytes.toString()).id, hash: createHash("sha256").update(bytes).digest("hex") };
});
const [first, second] = records.map(record => record.id);

async function waitFor(check, detail, max = 40000) {
  const end = Date.now() + max;
  let cause;
  while (Date.now() < end) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) { cause = error; }
    await pause(150);
  }
  throw new Error(detail, { cause });
}

async function launch(work) {
  const debug = path.join(profile, "DevToolsActivePort");
  fs.rmSync(debug, { force: true });
  const child = spawn(exe, [`--user-data-dir=${profile}`, "--remote-debugging-port=0"], {
    env: { ...process.env, ELECTRON_ENABLE_LOGGING: "1" }, stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.on("data", chunk => fs.appendFileSync(path.join(profile, "electron-stderr.log"), chunk));
  const exit = once(child, "exit");
  let browser;
  try {
    const endpoint = await waitFor(async () => {
      if (child.exitCode !== null) throw new Error("Preview exited early");
      const [port] = fs.readFileSync(debug, "utf8").split(/\r?\n/);
      return (await fetch("http://127.0.0.1:" + port + "/json/version").then(response => response.json())).webSocketDebuggerUrl;
    }, "isolated Electron debug endpoint");
    browser = await connect({ browserWSEndpoint: endpoint, defaultViewport: { width: 1550, height: 1050 } });
    const page = await waitFor(async () => (await browser.pages()).find(candidate => candidate.url().startsWith("http://127.0.0.1:")), "host window");
    const origin = new URL(page.url()).origin;
    page.on("pageerror", error => console.error("renderer:", error.message));
    page.on("console", message => {
      if (message.type() === "error" || message.type() === "warn") console.log("renderer " + message.type() + ":", message.text().slice(0, 500));
    });
    const offsite = [];
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.protocol.startsWith("http") && url.origin !== origin) offsite.push(url.origin);
    });
    const goto = id => page.goto(origin + "/chat/" + encodeURIComponent(id), { waitUntil: "domcontentloaded" });
    await work(page, goto);
    assert.deepEqual(offsite, []);
    await browser.close();
    await exit;
    assert.equal(child.exitCode, 0);
  } finally {
    browser?.disconnect();
    if (child.exitCode === null) {
      child.kill();
      await exit.catch(() => {});
    }
  }
}

const pane = "[data-session-plugin-panel]";
const input = ".pdf-reader input[type=file]";
const num = ".pdf-reader input[type=number]";
const textButton = (page, label) => page.evaluate(exact => {
  const button = Array.from(document.querySelectorAll("button")).find(control =>
    [control.ariaLabel, control.title, control.textContent.trim()].includes(exact));
  if (!button) throw new Error("Missing control " + exact);
  button.click();
}, label);
async function openPanel(page, label = "PDF 阅读器") {
  await waitFor(() => textButton(page, label).then(() => true), "top-bar action " + label);
  await page.waitForSelector(pane);
}
async function openPdf(page, file, total, expected = 1) {
  await page.waitForSelector(input);
  const handle = await page.$(input);
  await handle.uploadFile(file);
  try {
    await page.waitForFunction((selector, count, expectedPage) => {
      const field = document.querySelector(selector);
      return field && !field.disabled && field.max === String(count) && field.value === String(expectedPage) &&
        document.querySelector(".pdf-reader .pdfViewer canvas");
    }, { timeout: 20000 }, num, total, expected);
  } catch (error) {
    const notice = await page.$eval(".pdf-reader-notice", node => node.textContent);
    throw new Error("Open PDF " + path.basename(file) + " failed. " + notice, { cause: error });
  }
}
async function jump(page, to) {
  await page.$eval(num, (field, value) => {
    field.value = String(value);
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }, to);
  await page.waitForFunction((selector, value) => document.querySelector(selector).value === String(value), {}, num, to);
}

async function testStreaming(page, goto) {
  let finish;
  const provider = createServer((request, response) => {
    if (request.url === "/v1/models") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ data: [{ id: "pdf-reader-stream-test", object: "model" }] }));
      return;
    }
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (delta, reason) => response.write("data: " + JSON.stringify({
        id: "preview-test", model: "pdf-reader-stream-test", object: "chat.completion.chunk", created: 1,
        choices: [{ index: 0, delta, finish_reason: reason }],
      }) + "\n\n");
      send({ role: "assistant", content: "Streaming while reading" }, null);
      finish = () => {
        send({ content: " — finished." }, null);
        send({}, "stop");
        response.end("data: [DONE]\n\n");
      };
    });
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  try {
    const session = await page.evaluate(async baseUrl => {
      async function send(url, method, body, headers = {}) {
        const res = await fetch(url, { method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
        if (!res.ok) throw new Error(url + " " + res.status + " " + (await res.text()).slice(0, 400));
        return res.json();
      }
      const settings = await fetch("/api/custom-provider");
      await send("/api/custom-provider", "POST", { baseUrl, authMode: "keyless" }, { "If-Match": settings.headers.get("etag") });
      const chat = await send("/api/chats", "POST", { kind: "practice", title: "PDF stream test" });
      await send("/api/chats/" + chat.id + "/settings", "PUT", { model: { provider: "custom", id: "pdf-reader-stream-test" }, thinkingLevel: "off" });
      return chat.id;
    }, "http://127.0.0.1:" + provider.address().port + "/v1");
    await goto(session);
    const composer = '[data-testid="composer"] [contenteditable="true"]';
    await page.type(composer, "Test the parallel reader.");
    await openPanel(page);
    await openPdf(page, syllabus, 304);
    assert.equal(await page.$eval(composer, input => input.textContent), "Test the parallel reader.");
    await textButton(page, "发送");
    await waitFor(() => !!finish, "the mock provider should start streaming");
    await page.waitForFunction(() => document.body.textContent.includes("Streaming while reading"));
    await jump(page, 12);
    await page.waitForSelector('.pdf-reader .page[data-page-number="12"] canvas');
    assert.ok(!await page.evaluate(() => document.body.textContent.includes("— finished.")));
    finish();
    await page.waitForFunction(() => document.body.textContent.includes("— finished."));
    console.log("PASS practice response streamed through a local provider while PDF jumped and rendered");
  } finally {
    provider.closeAllConnections();
    provider.close();
  }
}

console.log("QA profile:", profile);
await launch(async (page, goto) => {
  await goto(first);
  const drawer = ".pdf-reader-scroller";
  await openPanel(page, "测试侧栏");
  await page.type("[name=panel-probe]", "keep me");
  const split = await page.$eval(pane, el => el.getBoundingClientRect().width / el.closest("[data-session-panel-layout]").clientWidth);
  assert.ok(split > 0.53 && split < 0.58, String(split));
  await textButton(page, "折叠侧栏");
  await textButton(page, "展开侧栏");
  assert.equal(await page.$eval("[name=panel-probe]", el => el.value), "keep me");
  await textButton(page, "关闭侧栏");
  console.log("PASS installed panel capability, default 45/55 split, retained content and close");

  await openPanel(page);
  await openPdf(page, syllabus, 304);
  await page.waitForSelector(".pdf-reader .textLayer span");
  const textSelection = await page.$eval(".pdf-reader .textLayer", layer => {
    const range = document.createRange();
    range.selectNodeContents(layer);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const text = selection.toString();
    selection.removeAllRanges();
    return text;
  });
  assert.match(textSelection, /Wave equation/);
  const theme = await page.$eval(".pdf-reader", el => {
    const html = document.documentElement;
    const before = getComputedStyle(el).backgroundColor;
    const saved = html.style.getPropertyValue("--background");
    html.style.setProperty("--background", before === "rgb(20, 20, 20)" ? "#eef0f4" : "#141414");
    const after = getComputedStyle(el).backgroundColor;
    if (saved) html.style.setProperty("--background", saved);
    else html.style.removeProperty("--background");
    return { before, after };
  });
  assert.notEqual(theme.before, theme.after);
  await jump(page, 182);
  await page.waitForSelector('.pdf-reader .page[data-page-number="182"] canvas');
  const cache = await page.$$eval(".pdf-reader .pdfViewer canvas", entries => entries.length);
  assert.ok(cache < 20, "bounded cached canvases: " + cache);
  await textButton(page, "放大");
  await textButton(page, "适合页面").catch(async () => page.select(".pdf-reader select", "page-fit"));
  await textButton(page, "目录");
  await page.waitForSelector(".pdf-reader-outline button");
  await textButton(page, "Chapter 1");
  await page.waitForFunction(selector => document.querySelector(selector).value === "1", {}, num);
  await textButton(page, "搜索");
  await page.type(".pdf-reader input[type=search]", "Wave equation");
  await page.waitForFunction(() => /\d+ \/ \d+/.test(document.querySelector(".pdf-reader-search span").textContent));
  await textButton(page, "关闭搜索");
  await jump(page, 143);
  await page.waitForSelector('.pdf-reader .page[data-page-number="143"] canvas');
  const metrics = await page.$eval(drawer, el => ({ y: el.scrollTop, height: el.clientHeight }));
  assert.ok(metrics.y > metrics.height && metrics.height > 0);
  const independent = await page.$eval(drawer, el => {
    const root = el.closest("[data-session-panel-layout]");
    const left = Array.from(root.querySelectorAll("div")).find(node =>
      node !== el && !node.closest("[data-session-plugin-panel]") &&
      /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 100);
    if (!left) return false;
    const pdfTop = el.scrollTop;
    const before = left.scrollTop;
    left.scrollTop = before > 100 ? 20 : 120;
    return left.scrollTop !== before && el.scrollTop === pdfTop;
  });
  assert.ok(independent, "the left transcript scrolls independently of the PDF");
  const bounds = await page.$eval(pane + ' [role="separator"]', node => {
    const { x, y, height } = node.getBoundingClientRect();
    return { x: x + 4, y: y + height / 3 };
  });
  await page.mouse.move(bounds.x, bounds.y);
  await page.mouse.down();
  await page.mouse.move(bounds.x - 80, bounds.y, { steps: 4 });
  await page.mouse.up();
  await textButton(page, "折叠侧栏");
  assert.equal(await page.$eval(pane, el => el.hasAttribute("data-session-plugin-panel-expanded")), false);
  await textButton(page, "展开侧栏");
  assert.equal(await page.$eval(num, field => field.value), "143");
  await openPdf(page, scanned, 3);
  await openPdf(page, other, 4);
  await jump(page, 2);
  await openPdf(page, syllabus, 304, 143);
  await goto(second);
  await openPanel(page);
  await openPdf(page, syllabus, 304);
  await jump(page, 7);
  console.log("PASS PDF file picker input, Chinese path, 304 pages, scan canvas, page jump, zoom, outline, search, drag, same-name files and independent sessions");
  if (actualTextbook) {
    const handle = await page.$(input);
    await handle.uploadFile(actualTextbook);
    await page.waitForFunction(selector => {
      const field = document.querySelector(selector);
      return !field.disabled && Number(field.max) > 100 &&
        !!document.querySelector(".pdf-reader .pdfViewer canvas");
    }, { timeout: 35000 }, num);
    const realCount = await page.$eval(num, field => Number(field.max));
    const destination = Math.floor(realCount * 0.57);
    await jump(page, destination);
    await page.waitForSelector('.pdf-reader .page[data-page-number="' + destination + '"] canvas');
    console.log("PASS actual textbook rendering and jump, total physical pages:", realCount);
  }
  await testStreaming(page, goto);
});

await launch(async (page, goto) => {
  await goto(first);
  await openPanel(page);
  await page.waitForFunction(() => document.querySelector(".pdf-reader-notice")?.textContent.includes("143"));
  await openPdf(page, syllabus, 304, 143);
  assert.equal(await page.$eval(".pdf-reader select", node => node.value), "page-fit");
  const split = await page.$eval(pane, el => el.getBoundingClientRect().width / el.closest("[data-session-panel-layout]").clientWidth);
  assert.ok(split > 0.57, "expected dragged ratio after restart " + split);
  const state = await page.evaluate(async () => {
    const res = await fetch("/api/plugins/pdf-reader", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: false }),
    });
    return res.status;
  });
  assert.equal(state, 200);
  await page.waitForSelector(pane, { hidden: true });
  console.log("PASS restart restores width, zoom and page, and disabling plugin closes only the panel");
});
const removed = path.join(profile, "removed-pdf-reader-package");
fs.renameSync(pluginPath, removed);
assert.equal(fs.existsSync(syllabus), true);
assert.equal(fs.existsSync(scanned), true);
for (const record of records) assert.equal(createHash("sha256").update(fs.readFileSync(path.join(data, "chats", record.file))).digest("hex"), record.hash);
console.log("PASS local removal preserves original PDFs and copied session bytes");
