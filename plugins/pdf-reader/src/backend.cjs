const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

const modes = new Set(["page-width", "page-fit"]);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function writeJson(directory, filename, value) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temp = path.join(directory, randomUUID() + ".tmp");
  try {
    fs.writeFileSync(temp, JSON.stringify(value) + "\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, path.join(directory, filename));
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function sessionHash(session) {
  if (typeof session !== "string" || !session.length || session.length > 180) throw new Error("无效会话标识。");
  return createHash("sha256").update(session).digest("hex");
}

function documentKey(file) {
  if (typeof file !== "string" || !/^[0-9a-f]{64}$/.test(file)) throw new Error("无效教材标识。");
  return file;
}

function validatePosition({ page, scale, layout, point, anchorPage, offset }) {
  if (!Number.isInteger(page) || page < 1 || page > 1000000 ||
    (!modes.has(scale) && !(typeof scale === "number" && Number.isFinite(scale) && scale >= 0.1 && scale <= 6))) {
    throw new Error("无效阅读位置。");
  }
  if (layout !== undefined && !["continuous", "single", "spread"].includes(layout)) throw new Error("无效阅读布局。");
  if (point !== undefined && (!Array.isArray(point) || point.length !== 2 ||
    !point.every(n => Number.isFinite(n) && Math.abs(n) <= 10000000))) throw new Error("无效页内坐标。");
  if (anchorPage !== undefined && (!point || !Number.isInteger(anchorPage) || anchorPage < 1 || anchorPage > 1000000))
    throw new Error("无效的定位页面。");
  if (offset !== undefined && (!Number.isInteger(offset) || Math.abs(offset) > 1000000)) throw new Error("无效印刷页码。");
}

function validateMark({ page, rects, note, quote }) {
  if (!Number.isInteger(page) || page < 1 || page > 1000000 || typeof note !== "string" || note.length > 2000 ||
      typeof quote !== "string" || quote.length > 6000 || !Array.isArray(rects) || !rects.length || rects.length > 200 ||
      !rects.every(r => Array.isArray(r) && r.length === 4 && r.every(n => Number.isFinite(n) && n >= 0 && n <= 1)
        && r[0] < r[2] && r[1] < r[3])) throw new Error("无效的 PDF 标注。");
}

function activate(ctx) {
  const records = path.join(ctx.dataDirectory, "positions");
  const prefs = "preferences.json";
  ctx.handle("preferences", () => readJson(path.join(ctx.dataDirectory, prefs)));
  ctx.handle("setWidth", ({ width }) => {
    if (!Number.isFinite(width) || width <= 0 || width >= 1) throw new Error("无效侧栏宽度。");
    writeJson(ctx.dataDirectory, prefs, { width });
  });
  ctx.handle("position", ({ session, file }) => {
    const directory = path.join(records, sessionHash(session));
    const filename = file === undefined ? "recent.json" : documentKey(file) + ".json";
    const data = readJson(path.join(directory, filename));
    if (data) {
      try { validatePosition(data); documentKey(data.file); } catch { return null; }
      if (file !== undefined && data.file !== file) return null;
    }
    return data;
  });
  ctx.handle("save", ({ session, file, name, page, scale, layout, point, anchorPage, offset }) => {
    const directory = path.join(records, sessionHash(session));
    const key = documentKey(file);
    if (typeof name !== "string" || !name.length || name.length > 255 || /[\\/\u0000-\u001f]/.test(name)) throw new Error("无效文件名。");
    const value = { file: key, name, page, scale, layout, point, anchorPage, offset };
    validatePosition(value);
    writeJson(directory, key + ".json", value);
    writeJson(directory, "recent.json", value);
  });
  // One atomic change per operation. Never replace a newer list with a
  // stale copy supplied by the viewer.
  ctx.handle("marks", ({ session, file, action, id, page, rects, note, quote }) => {
    const directory = path.join(ctx.dataDirectory, "marks", sessionHash(session));
    const filename = documentKey(file) + ".json";
    const list = readJson(path.join(directory, filename)) ?? [];
    if (!Array.isArray(list)) throw new Error("标注文件损坏。");
    for (const mark of list) {
      if (typeof mark?.id !== "string") throw new Error("标注文件损坏。");
      validateMark(mark);
    }
    if (action === "list") return list;
    if (action === "add") {
      validateMark({ page, rects, note, quote });
      list.push({ id: randomUUID(), page, rects, note, quote });
    } else {
      const index = list.findIndex(mark => mark.id === id);
      if (index < 0) throw new Error("标注已失效。");
      if (action === "delete") list.splice(index, 1);
      else if (action === "edit") {
        validateMark({ ...list[index], note });
        list[index].note = note;
      } else throw new Error("未知的标注操作。");
    }
    writeJson(directory, filename, list);
    return list;
  });
}

module.exports = { activate };
