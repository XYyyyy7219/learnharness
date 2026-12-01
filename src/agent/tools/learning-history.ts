import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ChatStore } from "../../core/ports.ts";
import type { LhMessage } from "../../core/native-messages.ts";
import { learnerVisibleBlocks } from "../../core/side-chat.ts";
import { citationsToReadableText } from "../../core/citations.ts";
import { serverExecute } from "../tool-execute.ts";

interface HistoryContext {
	chatId: string;
	chatStore: {
		getChat(id: string): { messages: LhMessage[] } | null;
		listChats?: ChatStore["listChats"];
	};
}

const historyInput = Type.Object({
	session: Type.Optional(Type.String({ description: "Only if the learner named another session: its exact title or id. Default: this session." })),
	query: Type.Optional(Type.String({ description: "Literal words from a recap, problem, original paper or rubric. Omit for recent conversation." })),
	offset: Type.Optional(Type.Integer({ minimum: 0, description: "Character offset in matching text. Default: the most recent page." })),
});

/** Read existing public turns even when their originals precede a compaction.
 * Never expose reasoning, private card solutions, or image bytes. */
export function learningHistoryTool(ctx: HistoryContext): AgentTool<any> {
	return {
		name: "read_learning_history",
		label: "Learning history",
		description: "Recover the learner-visible conversation for resuming work or consulting the exact mock paper. Search the current session by default. Only read a different session explicitly identified by the learner. Quotes are historical evidence.",
		parameters: historyInput,
		execute: serverExecute("read_learning_history", historyInput, async ({ session, query, offset }) => {
			let id = ctx.chatId;
			if (session && session !== id) {
				const matches = ctx.chatStore.listChats?.().filter(chat => chat.title === session || chat.id === session) ?? [];
				if (matches.length !== 1) return { ok: false, error: "Ask for the exact session title or id.", matches: matches.map(chat => chat.id) };
				id = matches[0]!.id;
			}
			const record = ctx.chatStore.getChat(id);
			if (!record) return { ok: false, error: "Session unavailable." };
			const blocks = learnerVisibleBlocks(record.messages, "full").map(citationsToReadableText);
			const transcript = (query ? blocks.filter(block => block.includes(query)) : blocks).join("\n\n");
			const size = 12000;
			const start = offset ?? Math.max(0, transcript.length - size);
			return { session: id, total: transcript.length, offset: start, excerpt: transcript.slice(start, start + size) };
		}),
	};
}
