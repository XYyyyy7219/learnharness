import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { userFacingTextOf } from "./native-messages.ts";

/** Only a real learner message can grant permission. A PDF brief, a quoted
 * instruction, a question about the plan and a host retry are not consent. */
export function sectionRequest(text: string) {
	const words = text.replace(/^\s*>.*$/gm, "").replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g, "").replace(/\s+/g, "");
	// This classifier is a fallback for older PDF calls and a narrow grant
	// for the two explicit exceptions. A new section defaults to plan-only
	// even if its number or name does not occur in the student's request.
	const next = /下(?:一|个|一个)?(?:小)?节/.test(words);
	const entry = next || /(?:开始|进入|转到|转入|学|讲|到|继续)(?:习|学习|学|讲|教材|第[一二三四五六七八九十百〇零\d]+章)?(?:第[一二三四五六七八九十百〇零\d]+(?:小)?节|§\d+|\d+[.．]\d+)/.test(words)
		|| /^(?:第[一二三四五六七八九十百〇零\d]+节|§\d+)[吧。！!]*$|(?:小节|本节)(?:学习|教学)?(?:计划|规划|路线)/.test(words);
	const planOnly = /只(?:需要|要|看|给|做|定|到|调整|修改).{0,8}(?:计划|规划|路线)|(?:先不|别|不要|不用|不必|暂不|不)(?:直接|继续|马上|开始)?(?:开讲|讲解|讲课|往下讲|讲了|讲[，。！!]|讲$)/.test(words)
		|| /(?<!不用|无需|不必)等我(?:说|确认|同意|继续)|我确认后/.test(words);
	const denied = planOnly || /为什么|怎么|要不要|如果|(?:不是说|没说|不是要|不要|别|不想|不必|不要理解为)(?:你)?(?:直接|继续|马上|跳过计划)/.test(words);
	const skip = !denied && /(?:无需|不要|不用|不必|跳过|省略|不做|不定)(?:再|先|给|制定|做|看|本节|小节|学习){0,4}(?:计划|规划|路线)/.test(words);
	const direct = !denied && (skip || /(?:直接|立即|马上|现在就|接着)(?:开始|给我|进入|正式)?(?:开讲|讲|教|上课)/.test(words)
		|| /(?:计划|路线).{0,8}(?:然后|后|并|接着|再|一起|同时)(?:直接|就|开始|继续|接着)?(?:讲|开讲)/.test(words));
	const resume = !next && !denied && !/[?？]|能否|不继续|继续(?:改|调整|看计划)/.test(words)
		&& /(?:^|[，,。！!])(?:好[的啊吧]?|可以|那|请|我们|嗯|行|现在|接下来|就|按计划|按原计划)*(?:继续|开始讲|开讲|讲第一|进入第[一1]个?单元|往下讲|goahead|continue)(?:吧|讲|学习|上课|往下|第|下去|[，,。！!]|$)/i.test(words);
	return { entry, planOnly, skip, direct, resume };
}

export function latestSectionRequest(messages: readonly AgentMessage[]) {
	const at = messages.findLastIndex(m => m.role === "user");
	const learner = messages[at];
	const text = learner?.role === "user" ? userFacingTextOf(learner.content).join("\n") : "";
	return { at, ...sectionRequest(text) };
}
