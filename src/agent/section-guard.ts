import type { AfterToolCallContext, AgentMessage, AgentTurnContext, BeforeToolCallContext } from "@earendil-works/pi-agent-core";
import { indexLearning } from "../core/learning-navigation.ts";
import { identifyLesson, locationOf } from "../core/navigation-structure.ts";
import { newMessageId, sectionReadJob, userFacingTextOf, type LhMessage } from "../core/native-messages.ts";
import { latestSectionRequest, sectionRequest } from "../core/section-entry.ts";
import { QUESTION_TOOLS } from "../core/pending.ts";

const needPlan = "这是教材新小节。先核对原页，调用 lesson_position(kind=section-plan，填写 nodeId、chapter、section、title)，再发独立小节学习计划。章图不能代替本节计划。";
const stopAtPlan = "本次只发本节计划表，发完结束本轮。等学生另发“继续”再开讲。不要调用讲解、测评或提问工具。";
const needPages = "仅收到教材核对任务的回执。没有核实原页不能开讲或编写本节计划。核实失败时修正路径或说明缺少哪些页。";

type Request = ReturnType<typeof latestSectionRequest>;
type PdfDetails = { kind?: string; jobId?: string; toolCallId?: string; result?: { brief?: string } };

function needsPages(args: Record<string, unknown>, request: Request) {
	return args.purpose === "section-plan" || request.entry || request.planOnly;
}

/** Follow a real dispatch through its completion/abort, including after a
 * restart. A path error creates no job, so the next tool can repair it. */
function sectionPages(messages: readonly AgentMessage[], request: Request) {
	const jobs = new Map<string, string>();
	let failed = false;
	const calls = new Map<string, Record<string, unknown>>();
	// A premature "continue" while the reader is running is not advance
	// consent. Retain the outstanding read across that learner message.
	let start = request.at;
	if (request.resume) {
		for (let i = start - 1; i >= 0; i--) {
			const previous = messages[i]!;
			if (previous.role === "toolResult" && previous.toolName === "lesson_position" && !previous.isError) break;
			if (previous.role !== "user") continue;
			start = i;
			if (!sectionRequest(userFacingTextOf(previous.content).join("\n")).resume) break;
		}
	}
	for (let i = start + 1; i < messages.length; i++) {
		const m = messages[i]!;
		if (m.role === "user") {
			calls.clear();
			if (!jobs.size) failed = false;
		} else if (m.role === "assistant") {
			calls.clear();
			for (const block of m.content) if (block.type === "toolCall" && block.name === "pdf") calls.set(block.id, block.arguments);
		} else if (m.role === "toolResult" && m.toolName === "pdf") {
			const args = calls.get(m.toolCallId);
			if (!args || (!sectionReadJob(m) && !needsPages(args, request))) continue;
			// Before V2.4 the scheduler persisted a string acknowledgment.
			// Only bind its documented identifier to the matching PDF call.
			const job = sectionReadJob(m) ?? (typeof m.details === "string" && /^Dispatched \(job ([^)]+)\)/.exec(m.details)?.[1]);
			if (!job || m.isError) { failed = true; continue; }
			jobs.set(job, m.toolCallId);
			failed = false;
		} else if (m.role === "custom" && (m.customType === "subagent-steer" || m.customType === "subagent-abort")) {
			const meta = m.details as PdfDetails | undefined;
			if (meta?.kind !== "pdf" || !meta.jobId || jobs.get(meta.jobId) !== meta.toolCallId) continue;
			jobs.delete(meta.jobId);
			const brief = meta.result?.brief;
			if (m.customType === "subagent-abort" || typeof brief !== "string" || !brief.trim() || /^PDF failed:/i.test(brief)) failed = true;
		}
	}
	return jobs.size ? "pending" : failed ? "failed" : "ready";
}

/** Read the same plan scopes as navigation, never the editable outline.
 * Pi assigns record IDs at settlement. Temporary IDs live only in this
 * projection so same-run plans can bind their visible passage too. */
function sectionHistory(messages: readonly AgentMessage[], args: Record<string, unknown>) {
	const native = messages.filter(m => m.role !== "system").map(m =>
		"id" in m && m.id ? m : { ...m, id: newMessageId() }) as LhMessage[];
	const index = indexLearning(native);
	const plan = index.activePlan;
	const node = plan?.tree.nodes.find(n => n.id === args.nodeId);
	if (!plan || !node) return;
	const target = identifyLesson(plan, node.title, "", locationOf(args));
	const links = index.rows.flatMap(row => {
		if (target.group) return row.group === target.group ? row.links : [];
		return row.links.filter(link => link.planId === plan.id && link.nodeId === node.id && !row.group);
	});
	const last = links.findLast(l => l.kind === "section-plan" || l.kind === "lesson" || l.kind === "supplement" || l.overview);
	return { last, scoped: !!target.group, prior: !!last && native.findIndex(m => m.id === last.target.messageId) <
		native.findLastIndex(m => m.role === "user") };
}

function positionProblem(messages: readonly AgentMessage[], args: Record<string, unknown>, request: Request) {
	const loc = locationOf(args);
	if (loc.kind === "chapter-plan") return;
	if (sectionPages(messages, request) !== "ready") return needPages;
	if (loc.kind === "section-plan") {
		if (!loc.section || !loc.chapter || !loc.title) return "小节计划必须提供 chapter、section 和具体 title。请核对教材后重新定位。";
		return;
	}
	const history = sectionHistory(messages, args);
	// Let the tool itself return its native unknown-node error. Legacy
	// unnumbered topic maps remain usable outside textbook transitions.
	if (!history) return;
	if (!loc.kind && (history.scoped || request.entry)) return needPlan + "仅传 nodeId 无法区分计划和讲解，请明确 kind。";
	if (request.skip) return;
	if (history.last?.kind === "section-plan") {
		if (!request.direct && !(history.prior && request.resume)) return stopAtPlan;
		return;
	}
	if (history.last) return;
	if (request.entry || loc.kind === "lesson" && (history.scoped || loc.section)) return needPlan;
}

/** Hooked into the existing teacher only. No extra model, no synthetic
 * learner message and no persisted cursor. Failed tools never grant progress. */
export function createSectionGuard() {
	let waitingForPlanText = false;
	let blocked = 0;
	const reject = (reason: string) => {
		blocked++;
		return { block: true, reason };
	};
	return {
		// A terminal tool error alone causes a client auto-retry. Stop via
		// the existing retryable request-error channel instead of spinning.
		prepare() {
			if (blocked >= 3) throw new Error("本节定位连续失败，已停止自动重试。请重试本次请求。");
		},
		before({ context, assistantMessage, toolCall, args }: BeforeToolCallContext) {
			const name = toolCall.name;
			if (waitingForPlanText && (name === "lesson_position" || name === "plan_init" || QUESTION_TOOLS.includes(name as typeof QUESTION_TOOLS[number]))) {
				return reject(stopAtPlan);
			}
			if (name !== "lesson_position") return;
			const request = latestSectionRequest(context.messages);
			const others = assistantMessage.content;
			if (others.some(b => b.type === "toolCall" && b.name === "pdf" && needsPages(b.arguments, request))) return reject(needPages);
			if (others.some(b => b.type === "toolCall" && b.name === "lesson_position" && b.id !== toolCall.id
				&& b.arguments.kind === "section-plan") && toolCall.arguments.kind !== "section-plan") return reject(needPlan);
			const issue = positionProblem(context.messages, args as Record<string, unknown>, request);
			if (issue) return reject(issue);
		},
		after({ context, toolCall, result, isError }: AfterToolCallContext) {
			if (!isError && !result.isError && toolCall.name === "pdf" && result.details?.jobId) {
				if (needsPages(toolCall.arguments, latestSectionRequest(context.messages))) {
					return { details: { jobId: result.details.jobId, waitForSectionPages: true } };
				}
				// Keep the legacy string receipt for independent reference lookups.
				const ack = result.content[0];
				if (ack?.type === "text") return { details: ack.text };
			}
			if (isError || result.isError || toolCall.name !== "lesson_position" || result.details?.ok !== true) return;
			blocked = 0;
			if (result.details.kind !== "section-plan") return;
			waitingForPlanText = !latestSectionRequest(context.messages).direct;
			const instruction = waitingForPlanText ? stopAtPlan : "先发独立计划原文，随后另行定位首讲。";
			return {
				details: { ...result.details, pauseAfterPlan: waitingForPlanText },
				content: [{ type: "text" as const, text: JSON.stringify({ ...result.details, instruction }) }],
			};
		},
		finish({ message, toolResults }: AgentTurnContext) {
			if (toolResults.some(sectionReadJob)) return true;
			if (!waitingForPlanText || toolResults.some(t => t.toolName === "lesson_position" && !t.isError && (t.details as {ok?: boolean} | undefined)?.ok)) return false;
			const failed = new Set(toolResults.filter(t => t.isError).map(t => t.toolCallId));
			return userFacingTextOf(message.content, failed).length > 0;
		},
	};
}
