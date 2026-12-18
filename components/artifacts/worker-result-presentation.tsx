"use client";

import { useState, type ReactNode } from "react";
import { CheckIcon, ChevronRight } from "lucide-react";
import { Hint } from "@/components/ui/hint";

/** Shared research/PDF completion grammar. The host owns the summary; only
 * the expanded body is replaceable by a plugin renderer. */
export function WorkerResultDetails({ heading, children, deferBody = false, icon = <CheckIcon className="size-3.5" />, testId, headerTestId, headerTooltip, disclosure = "labels", viewLabel = "view brief", hideLabel = "hide brief" }: {
	heading: ReactNode;
	children: ReactNode;
	deferBody?: boolean;
	icon?: ReactNode;
	testId?: string;
	headerTestId?: string;
	headerTooltip?: string;
	/** Native brief labels remain the default; compact results opt into a chevron. */
	disclosure?: "labels" | "chevron";
	viewLabel?: string;
	hideLabel?: string;
}) {
	// Closed PDF and research briefs can contain hundreds of formulas.
	// Keep the body mounted after its first expansion.
	const [visited, setVisited] = useState(false);
	const summary = (
		<summary data-testid={headerTestId} className="relative flex cursor-pointer select-none list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
			{icon}
			{heading}
			{disclosure === "chevron" ? (
				<ChevronRight aria-hidden="true" className="size-3 shrink-0 opacity-50 transition-transform group-open:rotate-90" />
			) : <>
				<span className="ml-1 text-xs text-muted-foreground/70 group-open:hidden">{viewLabel}</span>
				<span className="ml-1 hidden text-xs text-muted-foreground/70 group-open:inline">{hideLabel}</span>
			</>}
		</summary>
	);
	return (
		<details onToggle={deferBody ? event => { if (event.currentTarget.open) setVisited(true); } : undefined} data-testid={testId} className="group w-full text-xs text-muted-foreground">
			{headerTooltip ? <Hint label={headerTooltip}>{summary}</Hint> : summary}
			<div className="mt-2">{(!deferBody || visited) && children}</div>
		</details>
	);
}
