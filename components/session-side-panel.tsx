"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { PluginSessionSidePanelProps } from "@/src/core";
import type { RightPanelState } from "./right-panel-state";

const conversationMinimum = 360;
const panelMinimum = 300;
const handleWidth = 8;

/** The native tab handles width, collapse and close. Keep the live PDF DOM
 * mounted while a different tab is selected, including the file permission. */
export function ReaderTab({ panel, title, children }: { panel: RightPanelState; title: string; children: ReactNode }) {
	const [root, setRoot] = useState<HTMLElement | null>(null);
	const [hidden, setHidden] = useState(false);
	const snapshot = useSyncExternalStore(panel.subscribe, panel.getSnapshot, panel.getServerSnapshot);
	const active = snapshot.entries.find(item => item.id === snapshot.active);
	const expanded = snapshot.visible && !!root && active?.root.contains(root);
	return <aside ref={setRoot} aria-label={title} data-session-plugin-panel="" data-plugin-shortcut-owner="pdf-reader"
		data-pdf-tools-hidden={hidden || undefined} data-session-plugin-panel-expanded={expanded ? "" : undefined}
		className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
		<div className="flex shrink-0 justify-end border-b px-2">
			<button type="button" aria-expanded={!hidden} onClick={() => setHidden(value => !value)}
				className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
				{hidden ? "展开工具栏" : "收起工具栏"}
			</button>
		</div>
		<div className="min-h-0 flex-1 overflow-auto">{children}</div>
	</aside>;
}

export function sidePanelWidth(width: number, ratio: number) {
	const usable = width - handleWidth;
	return Math.min(Math.max(panelMinimum, Math.round(usable * ratio)), Math.max(panelMinimum, usable - conversationMinimum));
}

export function SessionSidePanel({ title, width = 0.55, collapsed = false, row, pluginId, onCollapse, onResize, onClose, children }: Pick<PluginSessionSidePanelProps, "title" | "width" | "collapsed"> & {
	row: HTMLElement;
	pluginId?: string;
	onCollapse(value: boolean): void;
	onResize(value: number): void;
	onClose(): void;
	children: ReactNode;
}) {
	const [rowWidth, setRowWidth] = useState(() => row.clientWidth);
	const [toolsHidden, setToolsHidden] = useState(false);
	const [dragWidth, setDragWidth] = useState<number>();
	const drag = useRef<{ id: number; width: number } | null>(null);
	const expand = useRef<HTMLButtonElement>(null);
	const canExpand = rowWidth >= conversationMinimum + panelMinimum + handleWidth;
	const open = !collapsed && canExpand;
	const panelWidth = sidePanelWidth(rowWidth, width);

	useLayoutEffect(() => {
		const resize = () => setRowWidth(row.clientWidth);
		const observer = new ResizeObserver(resize);
		resize();
		observer.observe(row);
		return () => observer.disconnect();
	}, [row]);

	function commitWidth(px: number) {
		onResize(Math.round(px / (rowWidth - handleWidth) * 1000) / 1000);
	}
	function toggle() {
		onCollapse(!collapsed);
		expand.current?.focus();
	}

	return <aside aria-label={title} data-session-plugin-panel="" data-pdf-tools-hidden={toolsHidden || undefined} data-session-plugin-panel-expanded={open ? "" : undefined}
		data-plugin-shortcut-owner={pluginId} className="relative flex h-full shrink-0 border-l border-border bg-background"
		style={{ width: open ? (dragWidth ?? panelWidth) + handleWidth : 36 }}
		onKeyDown={event => { if (event.key === "Enter" && !event.defaultPrevented) event.stopPropagation(); }}>
		{open && <div role="separator" aria-label="调整侧栏宽度" aria-orientation="vertical"
			aria-valuemin={Math.round(panelMinimum / (rowWidth - handleWidth) * 100)}
			aria-valuemax={Math.round((rowWidth - handleWidth - conversationMinimum) / (rowWidth - handleWidth) * 100)}
			aria-valuenow={Math.round((dragWidth ?? panelWidth) / (rowWidth - handleWidth) * 100)}
			tabIndex={0} className="w-2 shrink-0 touch-none cursor-col-resize outline-none hover:bg-accent focus-visible:bg-accent"
			onPointerDown={event => {
				if (event.button !== 0 || drag.current) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				drag.current = { id: event.pointerId, width: panelWidth };
			}}
			onPointerMove={event => {
				if (drag.current?.id !== event.pointerId) return;
				drag.current.width = sidePanelWidth(rowWidth, (row.getBoundingClientRect().right - event.clientX - handleWidth / 2) / (rowWidth - handleWidth));
				setDragWidth(drag.current.width);
			}}
			onPointerUp={event => {
				if (drag.current?.id !== event.pointerId) return;
				commitWidth(drag.current.width);
				drag.current = null;
				setDragWidth(undefined);
			}}
			onLostPointerCapture={() => { drag.current = null; setDragWidth(undefined); }}
			onKeyDown={event => {
				const step = { ArrowLeft: 24, ArrowRight: -24, Home: -rowWidth, End: rowWidth }[event.key];
				if (step === undefined) return;
				event.preventDefault();
				event.stopPropagation();
				commitWidth(sidePanelWidth(rowWidth, (panelWidth + step) / (rowWidth - handleWidth)));
			}} />}
		<div className="flex min-h-0 min-w-0 flex-1 flex-col">
			<div className={open ? "flex shrink-0 items-center gap-1 px-2 py-1" : "flex flex-col items-center gap-1 py-1"}>
				{open && <div className="mr-auto truncate text-sm font-medium">{title}</div>}
				{open && pluginId === "pdf-reader" && <button type="button" aria-expanded={!toolsHidden}
					className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
					onClick={() => setToolsHidden(hidden => !hidden)}>
					{toolsHidden ? "展开工具栏" : "收起工具栏"}
				</button>}
				<button ref={expand} type="button" className="size-7 rounded hover:bg-accent disabled:opacity-40"
					aria-label={open ? "折叠侧栏" : "展开侧栏"} aria-expanded={open} disabled={!canExpand}
					title={canExpand ? (open ? "折叠侧栏" : "展开侧栏") : "窗口过窄，请扩大窗口"}
					onClick={toggle}>{open ? "›" : "‹"}</button>
				<button type="button" className="size-7 rounded hover:bg-accent" aria-label="关闭侧栏" title="关闭侧栏" onClick={onClose}>×</button>
			</div>
			<div hidden={!open} className={open ? "min-h-0 flex-1 overflow-auto" : undefined}>{children}</div>
		</div>
	</aside>;
}
