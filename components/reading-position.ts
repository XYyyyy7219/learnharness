"use client";

import { useLayoutEffect, useRef } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";
import { MAX_POSITIONS, READING_KEY, validPosition, readPositions, writePositions, type ReadingPosition } from "../electron/reading-position-codec.cjs";
import { uiPreference } from "./ui-preferences";

export function capture(main: HTMLElement): ReadingPosition | undefined {
	const rect = main.getBoundingClientRect(), top = rect.top;
	// Prefer the paragraph crossing the top edge, including the offset inside
	// long answers. Searching from the viewport avoids forcing the entire DOM.
	const atTop = main.ownerDocument.elementFromPoint?.(rect.left + rect.width / 2, top + 12)?.closest<HTMLElement>("[data-reading-key]");
	let target = atTop && main.contains(atTop) ? atTop : undefined;
	if (!target) {
		const targets = main.querySelectorAll<HTMLElement>("[data-reading-key]");
		let low = 0, high = targets.length;
		while (low < high) {
			const mid = (low + high) >>> 1;
			if (targets[mid]!.getBoundingClientRect().bottom <= top) low = mid + 1;
			else high = mid;
		}
		target = targets[Math.min(low, targets.length - 1)];
	}
	if (target?.dataset.readingKey) return { key: target.dataset.readingKey, offset: target.getBoundingClientRect().top - top };
}

// One synchronous, memory-only IPC read per desktop document. A failed
// write or an incompatible profile leaves switching usable in memory.
function openPositions(doc: Document) {
	const preference = uiPreference(doc, READING_KEY);
	const positions = new Map<string, ReadingPosition>();
	let writable = false;
	try {
		const raw = preference.read();
		const restored = raw === null ? positions : readPositions(raw);
		if (restored) {
			for (const [id, position] of restored) positions.set(id, position);
			writable = true;
		}
	} catch { /* Storage unavailable. */ }
	return {
		get: (chat: string) => positions.get(chat),
		save(chat: string, next?: ReadingPosition) {
			if (next && !validPosition(chat, next.key, next.offset)) return;
			const old = positions.get(chat);
			if (old?.key === next?.key && old?.offset === next?.offset) return;
			positions.delete(chat);
			if (next) positions.set(chat, next);
			if (positions.size > MAX_POSITIONS) positions.delete(positions.keys().next().value!);
			if (!writable) return;
			try { void Promise.resolve(preference.write(writePositions(positions))).catch(() => { writable = false; }); }
			catch { writable = false; }
		},
	};
}

const memories = new WeakMap<Document, ReturnType<typeof openPositions>>();
export function readingPositions(doc: Document) {
	let memory = memories.get(doc);
	if (!memory) memories.set(doc, memory = openPositions(doc));
	return memory;
}

// The bottom is represented by absence: on return the existing follow mode
// can still show a newly settled turn. A graph link always takes priority.
export function ReadingPositionTracker({ chatId }: { chatId: string }) {
	const context = useStickToBottomContext();
	const current = useRef(context);
	current.current = context;
	useLayoutEffect(() => {
		const main = current.current.scrollRef.current;
		if (!main || !main.addEventListener) return;
		const doc = main.ownerDocument;
		const memory = readingPositions(doc);
		const saved = !window.location.hash && memory.get(chatId);
		const target = saved && main.querySelector<HTMLElement>('[data-reading-key="' + CSS.escape(saved.key) + '"]');
		let timer = 0, settle = 0;
		let restoring = !!target;
		const abort = new AbortController();
		const interrupt = () => {
			restoring = false;
			window.clearTimeout(settle);
			abort.abort();
		};
		if (target && saved) {
			const start = performance.now();
			const align = () => {
				if (!main.contains(target) || window.location.hash) return interrupt();
				current.current.stopScroll();
				const delta = target.getBoundingClientRect().top - main.getBoundingClientRect().top - saved.offset;
				if (Math.abs(delta) > 1) main.scrollTop += delta;
				if (performance.now() - start < 750) settle = window.setTimeout(align, 65);
				else interrupt();
			};
			for (const name of ["pointerdown", "keydown", "wheel", "touchstart", "hashchange"]) {
				window.addEventListener(name, interrupt, { capture: true, passive: true, signal: abort.signal });
			}
			align();
		}
		const save = () => {
			if (restoring || !main.clientHeight || !main.isConnected) return;
			if (main.scrollHeight - main.scrollTop - main.clientHeight <= 4) memory.save(chatId);
			else {
				const position = capture(main);
				if (position) memory.save(chatId, position);
			}
		};
		const schedule = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(save, 240);
		};
		main.addEventListener("scroll", schedule, { passive: true });
		window.addEventListener("pagehide", save);
		return () => {
			window.clearTimeout(timer);
			main.removeEventListener("scroll", schedule);
			window.removeEventListener("pagehide", save);
			save();
			interrupt();
		};
	}, [chatId]);
	return null;
}
