// Local profile installation. Stop the app before changing the native settings file.
import fs from "node:fs";
import path from "node:path";
import { PATHS, SETTINGS_FILE, PROMPTS_OVERRIDE_DIR } from "../config.ts";
import { writeFileAtomicSync } from "../src/store/atomic-write.ts";
import { allSegmentPaths, readPromptOverride } from "../src/agent/prompt-segments.ts";

const command = process.argv[2] ?? "status";
const preset = path.join(PATHS.root, "profiles", "personal-v1");
const previousFile = path.join(PATHS.data, ".personal-v1-switches.json");
if (!["enable", "original", "status"].includes(command)) throw new Error("Use enable, original, or status.");

function loadSettings() {
	let raw;
	try { raw = fs.readFileSync(SETTINGS_FILE, "utf8"); }
	catch (error) {
		if (error.code === "ENOENT") return { version: 1 };
		throw error;
	}
	const record = JSON.parse(raw.replace(/^\uFEFF/, ""));
	for (const field of [record, record?.agent ?? {}, record?.agent?.prompts ?? {}]) {
		if (!field || typeof field !== "object" || Array.isArray(field)) throw new Error("Invalid settings. Check the existing file before installing a profile.");
	}
	return record;
}

function apply() {
	const known = new Set(allSegmentPaths());
	const keys = fs.readdirSync(preset, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
		.map(entry => path.relative(preset, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")).sort();
	if (!keys.length || keys.some(key => !known.has(key))) throw new Error("Profile and installed LearnHarness segments differ.");
	const record = loadSettings();
	const switches = { ...record.agent?.prompts };
	const files = keys.map(key => ({
		key, live: readPromptOverride(key), text: fs.readFileSync(path.join(preset, key), "utf8"),
	}));
	if (command === "status") {
		const on = files.filter(file => switches[file.key] === true && file.live !== null);
		const exact = on.filter(file => file.live === file.text);
		console.log(`${PATHS.data}\n${on.length}/${keys.length} enabled; ${exact.length} match personal-v1.`);
		return;
	}
	// Preflight every path before writing. Never replace a personal prompt, even
	// when currently disabled. Exclusive creation permits recovery after interruption.
	if (command === "enable") {
		for (const file of files) {
			if (file.live !== null && file.live !== file.text) throw new Error(`Custom override at ${file.key}; preserved. Use a separate LH_DATA_DIR or compare the files first.`);
			if (file.live === null && switches[file.key] === true) throw new Error(`Repair orphaned switch ${file.key} in Settings first.`);
		}
		// Preserve explicit false and previously enabled identical overrides.
		// Keep this receipt until restoration succeeds, including across retries.
		if (!fs.existsSync(previousFile)) {
			const previous = Object.fromEntries(keys.map(key => [key, switches[key] ?? null]));
			writeFileAtomicSync(previousFile, JSON.stringify(previous));
		}
		for (const { key, text, live } of files) {
			if (live === null) {
				const target = path.join(PROMPTS_OVERRIDE_DIR, key);
				fs.mkdirSync(path.dirname(target), { recursive: true });
				fs.writeFileSync(target, text, { flag: "wx" });
			}
			switches[key] = true;
		}
	} else {
		if (!fs.existsSync(previousFile)) {
			console.log("No installation receipt in this data directory; existing switches preserved.");
			return;
		}
		const previous = JSON.parse(fs.readFileSync(previousFile, "utf8"));
		for (const [key, value] of Object.entries(previous)) {
			if (!known.has(key) || (value !== null && typeof value !== "boolean")) throw new Error("Invalid profile receipt.");
			if (value === null) delete switches[key];
			else switches[key] = value;
		}
	}
	const next = { ...record, agent: { ...record.agent, prompts: switches } };
	writeFileAtomicSync(SETTINGS_FILE, JSON.stringify(next, null, "\t") + "\n");
	if (command === "original") fs.unlinkSync(previousFile);
	console.log(`${command === "enable" ? "Enabled personal-v1" : "Restored source rules"} in ${PATHS.data}`);
}

if (command === "status") apply();
else {
	fs.mkdirSync(PATHS.data, { recursive: true });
	const lock = path.join(PATHS.data, ".learning-profile.lock");
	const fd = fs.openSync(lock, "wx");
	try { apply(); }
	finally { fs.closeSync(fd); fs.unlinkSync(lock); }
}
