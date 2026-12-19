import type { LhViewMessage } from "@/src/core";

export function isSubagentSteer(message: LhViewMessage): boolean {
	return (message.metadata as { subagentResult?: unknown } | undefined)?.subagentResult != null;
}

/** Keep the latest learner turn and any live tail fully laid out. Background
 * deliveries and aborts carry teacher-facing text, not a new learner turn. */
export function newestLearnerTurnFrom(messages: readonly LhViewMessage[]): number {
	return messages.findLastIndex((message) => message.role === "user" && !isSubagentSteer(message)
		&& message.parts.some((part) => part.type === "text" || part.type === "image"));
}

// Single-source turns only. Tool groups, multi-part selections, pending
// questions, citations, diagrams and plugin lifecycles stay on the full path.
export function historicalProse(message: LhViewMessage, liveId?: string) {
	const { id, parts } = message;
	if (!id) return;
	const first = parts[0];
	if (message.role === "user") {
		if (parts.length !== 1 || first?.type !== "text" || !first.text || isSubagentSteer(message)
			|| /[\[\]\x60]/.test(first.text)) return;
		return { readingKey: "user:" + id, text: first.text };
	}
	const part = parts[1];
	if (message.role !== "assistant" || parts.length !== 2 || first?.type !== "step-start" || first.sourceMessageId !== id
		|| part?.type !== "text" || part.id !== id + "-t0" || part.id === liveId || part.pluginProblem || part.pluginQuestion
		|| !part.text?.trim() || part.text.includes("```") || part.text.includes("~~~")) return;
	return { readingKey: part.id, text: part.text };
}
