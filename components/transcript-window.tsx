"use client";

import { memo, startTransition, useEffect, useRef, useState, type RefObject } from "react";
import { type PluginConfig } from "streamdown";
import { MessageResponse, streamdownPlugins } from "./ai-elements/message";
import { cachedMath } from "./transcript-math";
import type { SessionScrollContext } from "./session-navigation";

function newCache() {
	const heights = new Map<string, { length: number; height: number }>();
	return {
		plugins: { ...streamdownPlugins, math: cachedMath() } as PluginConfig,
		height(id: string, length: number) {
			const measured = heights.get(id);
			return measured?.length === length ? measured.height : Math.min(32000, 32 * Math.ceil(length / 44));
		},
		measure(id: string, length: number, height: number) {
			if (height < 1) return;
			heights.set(id, { length, height });
			if (heights.size > 1024) heights.delete(heights.keys().next().value!);
		},
	};
}

// Only reusable display data survives a switch. Do not retain a Chat,
// detached DOM, plugin actions, the live stream or a server-side cache.
export function recentTranscripts() {
	const recent = new Map<string, ReturnType<typeof newCache>>();
	return (chat: string) => {
		const value = recent.get(chat) ?? newCache();
		recent.delete(chat);
		recent.set(chat, value);
		if (recent.size > 3) recent.delete(recent.keys().next().value!);
		return value;
	};
}
const recent = recentTranscripts();

export function transcriptWindow(chat: string, scroll: RefObject<SessionScrollContext | null>) {
	const cache = typeof document === "undefined" ? newCache() : recent(chat);
	const waiting = new Map<Element, () => void>();
	const groups = new Map<string, Set<() => void>>();
	let observer: IntersectionObserver | undefined;
	let sizes: ResizeObserver | undefined;
	const measurements = new Map<Element, (height: number) => void>();
	return {
		...cache,
		watch(element: HTMLElement, reveal: () => void) {
			if (typeof IntersectionObserver === "undefined") { reveal(); return; }
			// Selection offsets are relative to the full native message.
			const source = element.dataset.sourceMessageId;
			const group = (source && groups.get(source)) || new Set<() => void>();
			if (source) groups.set(source, group);
			group.add(reveal);
			const revealMessage = () => { for (const show of group) show(); };
			waiting.set(element, revealMessage);
			observer ??= new IntersectionObserver(entries => {
				startTransition(() => {
					for (const entry of entries) if (entry.isIntersecting) waiting.get(entry.target)?.();
				});
			}, { root: scroll.current?.scrollRef.current, rootMargin: "700px 0px" });
			observer.observe(element);
			element.addEventListener("lh:reveal-passage", revealMessage);
			return () => {
				element.removeEventListener("lh:reveal-passage", revealMessage);
				group.delete(reveal);
				if (source && !group.size) groups.delete(source);
				waiting.delete(element);
				observer?.unobserve(element);
				if (!waiting.size) observer?.disconnect();
			};
		},
		track(element: HTMLElement, key: string, length: number) {
			if (typeof ResizeObserver === "undefined") return;
			sizes ??= new ResizeObserver(entries => {
				for (const entry of entries) measurements.get(entry.target)?.(entry.contentRect.height);
			});
			measurements.set(element, height => cache.measure(key, length, height));
			sizes.observe(element);
			return () => {
				measurements.delete(element);
				sizes?.unobserve(element);
				if (!measurements.size) sizes?.disconnect();
			};
		},
		// Session Find indexes the rendered text, including tables and math.
		revealAll() { for (const reveal of waiting.values()) reveal(); },
	};
}

// Keep the original anchor even for distant history. Once visited, leave
// the content mounted for selection, scrolling back and interactive charts.
export const TranscriptPassage = memo(function TranscriptPassage({
	view, readingKey, sourceId, anchor, defer, streaming, text,
}: {
	view: ReturnType<typeof transcriptWindow>;
	readingKey?: string; sourceId?: string; anchor?: string; defer: boolean; streaming: boolean; text?: string;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const length = text?.length ?? 0;
	const [ready, setReady] = useState(!defer || !readingKey || !length);
	const pending = !ready && defer && !streaming && !!readingKey && !!length;
	useEffect(() => {
		const element = ref.current;
		if (!element || !readingKey) return;
		if (pending) return view.watch(element, () => setReady(true));
		if (!streaming) return view.track(element, readingKey, length);
	}, [pending, view, readingKey, length, streaming]);

	return <div ref={ref} id={anchor} data-reading-key={readingKey} data-source-message-id={sourceId}
		className="lh-source-passage" aria-busy={pending || undefined}>
		{pending ? <div data-pending-passage="" style={{ height: view.height(readingKey, length) }} />
			: <MessageResponse plugins={streaming ? streamdownPlugins : view.plugins} streaming={streaming}>{text}</MessageResponse>}
	</div>;
});
