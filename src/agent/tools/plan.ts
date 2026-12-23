import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { serverExecute } from "../tool-execute.ts";
import type { PlanToolResult, PlanTree } from "../../core/contracts.ts";
import type { ChatStore } from "../../core/ports.ts";
import { createTree, PlanTreeError } from "../../core/plan-tree.ts";
import { parseMermaidPlan } from "./mermaid-plan.ts";
import { lessonKinds, type PlanLocation } from "../../core/navigation-structure.ts";

/** The binding-id reminder riding plan_init's slim content (owner,
 *  2026-10-09): plan_init is the exact moment the node ids become
 *  load-bearing — every later quiz/explain call must reference one. The
 *  field-drop incidents (tools_fails_2) showed the turn's tail is where
 *  discipline slips; the reminder lands right there. */
const PLAN_NODE_IDS_REMINDER =
	"These are the plan's node ids — the only valid nodeId values for every quiz and explain call from here on. Reference them exactly.";

/** What the plan tools close over (the plan-tree half of the tool context). */
export interface PlanToolContext {
	chatId: string;
	/** The storage port plan tools persist through. */
	chatStore: ChatStore;
}

/**
 * The plan tool — AUTHOR-ONCE protocol (2026-09-03 design pass): the teacher
 * WRITES the map and never tracks progress. One tool, plan_init, takes the
 * whole dependency map as a mermaid `graph TD` block:
 *
 *   - call it ONCE right after the probe concludes, to present the map (the
 *     LEARNER'S ACCEPTANCE of the presented plan, not this call, ends
 *     planning — docs/archive/probe-teach-split.md §4)
 *   - statuses (current / visited / upcoming) are derived from question
 *     tags and, for the textbook profile, validated lesson_position results.
 *     Both locate a learner on the map without declaring mastery.
 *   - re-call it any time the map is wrong: the new block replaces the tree
 *     wholesale. Node slugs are permanent — the map tracks nothing between
 *     rewrites
 *   - checks name the node they assess (quiz nodeId, validated against the
 *     live tree at the call boundary)
 *
 * The former mutation tools (add/update/remove node/edge, set_current,
 * mark_done) are gone by design: restructuring is a rewrite, tracking is
 * derived. SERVER-SIDE with execute: parse → validate → persist. The
 * result is CONTEXT-SLIM (owner, context diet 2026-10-09): the model
 * WROTE the mermaid one message ago, so content never echoes the tree —
 * it carries the validated nodeIds + the binding-nodeId reminder (the
 * exact moment the ids become load-bearing); `details` keeps the full
 * tree for the record and the plan popup (latestTree reads it — the
 * agent-invisible channel, serializer-verified).
 */
const planInitInput = Type.Object({
	mermaid: Type.String({
		minLength: 1,
		description:
			"A mermaid graph block (any direction), e.g.:\ngraph TD\n  primitives[Number primitives] --> operators[Arithmetic operators] --> expressions[Evaluating expressions]\n" +
			"The only strict rule: ids are permanent lowercase slugs (a-z, 0-9, hyphens/underscores) — checks reference them via nodeId. " +
			"Titles are free single-line text; `-->` means 'from = prerequisite' (chains fine); no subgraphs, styles, or classes.",
	}),
});

const heading = (description: string) => Type.Optional(Type.String({ minLength: 1, maxLength: 160, pattern: "^[^\\r\\n]+$", description }));
const chapter = heading("Stable textbook chapter, e.g. 第1章. Omit if unknown.");
const textbookPlan = Type.Object({
	...planInitInput.properties, chapter,
	book: heading("Verified textbook title. Keep it stable across chapter revisions."),
	edition: heading("Verified edition or volume. Omit if unknown."),
	reason: heading("Reason for a structural revision, in the learner's language."),
	change: Type.Optional(Type.Union([Type.Literal("new"), Type.Literal("revise")])),
});
const positionInput = Type.Object({
	nodeId: Type.String({ minLength: 1 }), chapter,
	section: heading("Stable section number and name, e.g. §3 卢瑟福散射公式. Omit on chapter-plan."),
	kind: Type.Optional(Type.String({ enum: [...lessonKinds], pattern: "^(" + lessonKinds.join("|") + ")$" })),
	title: heading("Short title of this particular visible passage, not a sequence number."),
});

export function planTools(ctx: PlanToolContext, textbook = false): Record<string, AgentTool<any>> {
	return {
		...(textbook ? {
			lesson_position: {
				name: "lesson_position",
				label: "Lesson position",
				description: "Before each textbook plan or unit provide nodeId, chapter, section, kind and title. For a new section use section-plan first. Deliver the visible plan only and stop until the learner says 继续. Never batch a plan with its lesson. A chapter-plan is not a section-plan. No extra question.",
				parameters: positionInput,
				executionMode: "sequential" as const,
				execute: serverExecute("lesson_position", positionInput, async ({ nodeId, chapter, section, title, kind }) => {
					const tree = ctx.chatStore.getChat(ctx.chatId)?.tree;
					if (!tree?.nodes.some(node => node.id === nodeId)) return { ok: false, error: "Choose an existing nodeId from the current plan." };
					return { ok: true, nodeId, ...(chapter && { chapter }), ...(section && { section }),
						...(kind && { kind }), ...(title && { title }) };
				}),
			},
		} : {}),
		plan_init: {
			name: "plan_init",
			label: "plan_init",
			description: textbook
				? "Submit the verified chapter map (change=new), or update its structure (change=revise). Keep stable node ids. Ordinary progress, questions and supplements only need lesson_position."
				: "Write or REWRITE this session's plan map — the dependency graph the learner follows live in the plan window. " +
				"Call once right after the probe concludes, to present the map; re-call whenever the map is wrong (the new block replaces the old tree). " +
				"A mermaid graph block (any direction): one node per line (`slug[Short Title]` — slugs are permanent lowercase ids: a-z, 0-9, hyphens/underscores), " +
				"`-->` edges meaning 'from must be understood before to' (chains fine). 5–15 nodes: a map, not a syllabus — one reasoning step per node, compress. " +
				"Every check you fire names the node it assesses via `nodeId`; where the lesson stands derives from those tags.",
			parameters: textbook ? textbookPlan : planInitInput,
			execute: serverExecute("plan_init", textbook ? textbookPlan : planInitInput, async input => {
				const { mermaid } = input;
				const { chapter, change, book, edition, reason } = input as PlanLocation;
				const { chatId, chatStore } = ctx;
				const record = chatStore.getChat(chatId);
				if (!record) return { ok: false, error: `Chat not found: ${chatId}` };

				const parsed = parseMermaidPlan(mermaid);
				if (!parsed.ok || !parsed.plan) {
					// The parser collects every problem; the teacher fixes and retries.
					// No tree echo — the model needs the problems, not a restatement of
					// the map it is rewriting (owner, context diet 2026-10-09).
					return { ok: false, error: parsed.problems.join("\n") };
				}
				try {
					// createTree validates the structure (duplicate ids, missing
					// edge endpoints, self-loops, cycles → PlanTreeError).
					const next = createTree(parsed.plan.nodes, parsed.plan.edges);
					chatStore.saveTree(chatId, next);
					// Context diet: content = the validated nodeIds + the reminder (the
				// ids just became binding for every quiz/explain call); details =
					// the full tree for the record/UI — the plan popup's latestTree
					// seam, agent-invisible (the serializer sends content only).
					return {
						text: JSON.stringify({
							ok: true,
							nodeIds: next.nodes.map((n) => n.id),
							reminder: PLAN_NODE_IDS_REMINDER,
						}),
						details: { ok: true, tree: next, ...(textbook && {
							...(chapter && { chapter }), ...(change && { change }), ...(book && { book }),
							...(edition && { edition }), ...(reason && { reason }),
						}) },
					};
				} catch (err) {
					if (err instanceof PlanTreeError) return { ok: false, error: err.message };
					throw err;
				}
			}),
		},
	};
}
