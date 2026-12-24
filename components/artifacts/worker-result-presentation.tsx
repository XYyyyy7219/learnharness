"use client";

import { useState, type ReactNode } from "react";
import { CheckIcon } from "lucide-react";
import { Hint } from "@/components/ui/hint";
import { TranscriptChevron, TranscriptSummary } from "@/components/transcript-entry";

/** Shared research/PDF completion grammar. The host owns the summary; only
 * the expanded body is replaceable by a plugin renderer. */
export function WorkerResultDetails({ heading, children, deferBody = false, icon = <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />, testId, headerTestId, headerTooltip }: {
	heading: ReactNode;
	children: ReactNode;
	deferBody?: boolean;
	icon?: ReactNode;
	testId?: string;
	headerTestId?: string;
	headerTooltip?: string;
}) {
	// Closed PDF and research briefs can contain hundreds of formulas.
	// Keep the body mounted after its first expansion.
	const [visited, setVisited] = useState(false);
	const summary = (
		<TranscriptSummary data-testid={headerTestId} className="relative select-none">
			{icon}
			{heading}
			<TranscriptChevron />
		</TranscriptSummary>
	);
	return (
		<details onToggle={deferBody ? event => { if (event.currentTarget.open) setVisited(true); } : undefined} data-testid={testId} className="group w-full text-xs text-muted-foreground">
			{headerTooltip ? <Hint label={headerTooltip}>{summary}</Hint> : summary}
			<div className="mt-2">{(!deferBody || visited) && children}</div>
		</details>
	);
}
