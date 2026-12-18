"use strict";

const READING_KEY = "lh:reading-positions";
const MAX_POSITIONS = 256;
const id = value => typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,320}$/.test(value);

function validPosition(chat, key, offset) {
	return id(chat) && id(key) && Number.isFinite(offset) && Math.abs(offset) <= 1000000;
}

function readPositions(raw) {
	if (typeof raw !== "string" || raw.length > 200000) return;
	let data;
	try { data = JSON.parse(raw); } catch { return; }
	if (data?.version !== 1 || !Array.isArray(data.positions) || data.positions.length > MAX_POSITIONS) return;
	const positions = new Map();
	for (const entry of data.positions) {
		if (!Array.isArray(entry) || entry.length !== 3) return;
		const [chat, key, offset] = entry;
		if (positions.has(chat) || !validPosition(chat, key, offset)) return;
		positions.set(chat, { key, offset });
	}
	return positions;
}

function writePositions(positions) {
	return JSON.stringify({ version: 1, positions: Array.from(positions, ([chat, { key, offset }]) => [chat, key, offset]) });
}

module.exports = { READING_KEY, MAX_POSITIONS, validPosition, readPositions, writePositions };
