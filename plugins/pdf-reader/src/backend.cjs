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

function validatePosition({ page, scale }) {
  if (!Number.isInteger(page) || page < 1 || page > 1000000 ||
    (!modes.has(scale) && !(typeof scale === "number" && Number.isFinite(scale) && scale >= 0.1 && scale <= 6))) {
    throw new Error("无效阅读位置。");
  }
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
    return readJson(path.join(directory, filename));
  });
  ctx.handle("save", ({ session, file, name, page, scale }) => {
    const directory = path.join(records, sessionHash(session));
    const key = documentKey(file);
    if (typeof name !== "string" || !name.length || name.length > 255 || /[\\/\u0000-\u001f]/.test(name)) throw new Error("无效文件名。");
    validatePosition({ page, scale });
    const value = { file: key, name, page, scale };
    writeJson(directory, key + ".json", value);
    writeJson(directory, "recent.json", value);
  });
}

module.exports = { activate };
