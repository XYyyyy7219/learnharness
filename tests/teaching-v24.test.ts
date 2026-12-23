import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxText, fauxToolCall, type AssistantMessage } from "@earendil-works/pi-ai";
import { sectionRequest } from "../src/core/section-entry.ts";
import { buildAbortSteer, buildSubagentSteer, type JobRecord } from "../src/core/contracts/jobs.ts";
import { derivePlanStatusesLh } from "../src/core/contracts/plan.ts";
import { indexLearning, resolvePassage } from "../src/core/learning-navigation.ts";
import { endsInSectionPlan, needsContinuation, newMessageId, newUserMessage, type LhMessage, userFacingTextOf } from "../src/core/native-messages.ts";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-teaching-v24-"));
process.env.LH_DATA_DIR = path.join(scratch,"data");
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const { chatStore } = await import("../src/store/chats.ts");
const { jobStore } = await import("../src/store/jobs.ts");
const { createTeacherAgent, composeInstructions } = await import("../src/agent/teacher-agent.ts");
const file = path.join(scratch, "synthetic.pdf");
fs.writeFileSync(file, "Admission fixture only. No worker opens this file.");
const chapter = "第1章";
const section = "§4 卢瑟福公式的实验验证";
const request = "别测评了，有点力竭了，我们开始下一节吧";
const planText = "## 第1章 §4 卢瑟福公式的实验验证｜小节学习计划\n印刷第19–21页，PDF第31–33页，止于 §5 前。\n|教学单元|要弄清的问题|学到什么程度|\n|---|---|---|\n|盖革－马斯顿实验|怎样检验预言|能读懂实验图|";
const position = { nodeId:"check", chapter, section, kind:"section-plan", title:"实验路线" };
const lesson = { ...position, kind:"lesson", title:"盖革－马斯顿实验" };
const tree = { version:1, nodes:[{id:"prior",title:"第1章 §3 散射公式"},{id:"check",title:"第1章 "+section}], edges:[] };
const say = (text: string) => ({ ...fauxAssistantMessage(text), id:newMessageId() });
type Args = Parameters<typeof fauxToolCall>[1];
function tool(name: string, args: Args, before?: string) {
	return fauxAssistantMessage([...(before ? [fauxText(before)] : []), fauxToolCall(name,args)], {stopReason:"toolUse"});
}
function receipt(name:string, args:Args, details:object = args): LhMessage[] {
	const call = tool(name,args);
	const block = call.content[0]!;
	assert.ok(block.type === "toolCall");
	return [{ ...call, id:newMessageId() }, { id:newMessageId(), role:"toolResult", toolName:name, toolCallId:block.id,
		content:[], timestamp:1, isError:false, details:{ok:true,...details} }] as LhMessage[];
}
const positionCall = (args:Args, before?:string) => tool("lesson_position",args,before);
function setup(extra:LhMessage[] = [], long = false) {
	const id = chatStore.createChat("合成教材验证").id;
	const prior = {nodeId:"prior",chapter,section:"§3 散射公式",kind:"lesson",title:"碰撞参数"};
	const history:LhMessage[] = [
		...receipt("plan_init",{}, {tree,chapter,change:"new",book:"合成原子物理",edition:"一"}),
		...receipt("lesson_position",prior), say("# 第1章 §3 散射公式\n碰撞参数与散射角。"),
		...(long ? Array.from({length:120}, (_,i)=>[newUserMessage("§3 插问 "+i),say("§3 原理分析。".repeat(80))]).flat() : []),
		say("原成绩 35/40。三项补充已讲、未独立验证。下一步进行补测。"), ...extra,
	];
	chatStore.saveTree(id,tree);
	chatStore.saveMessages(id,history);
	return id;
}
function opened(id:string) { return chatStore.getChat(id)!; }
async function run(id:string,input:string|LhMessage, ...script:AssistantMessage[]) {
	const start = opened(id).messages;
	const jobs:JobRecord[] = [];
	const faux = createFauxCore({});
	faux.setResponses(script);
	const engine={model:faux.getModel(),streamFn:faux.streamSimple};
	const agent = createTeacherAgent({chatId:id,chatStore,jobStore,spawn(job){jobs.push(job);}},
		{engine,messages:[...start,typeof input === "string" ? newUserMessage(input) : input]});
	await agent.continue();
	const history = agent.state.messages.filter(m=>m.role!=="system").map(m=>("id" in m && m.id ? m : {...m,id:newMessageId()})) as LhMessage[];
	const delta = history.slice(start.length);
	const replies = delta.filter(m=>m.role==="assistant");
	assert.ok(replies.length);
	for(const m of replies) assert.notEqual(m.stopReason,"error",m.errorMessage);
	chatStore.saveMessages(id,history);
	const messages = opened(id).messages;
	const receipts = delta.filter(m=>m.role==="toolResult");
	return {messages,jobs,receipts,text:replies.flatMap(m=>userFacingTextOf(m.content)),replies};
}
function brief(job:JobRecord, failed=false) {
	return buildSubagentSteer(job,{path:file,question:"§4",brief:failed?"PDF failed: missing pages":"§4 教材，第31–33页有四个单元。",pagesRead:failed?[]:[31,32,33],pagesConsulted:[31,32,33]});
}

test("§3 → §4: skip only the supplement, failed path then async dispatch, stop at route, restart, continue",async()=>{
	const id = setup([],true);
	const original = opened(id);
	const saved = JSON.stringify(original.messages);
	const check = (name:string) => tool("pdf",{path:name,question:"核对第1章 §4，PDF 第31–33页。"});
	const start = await run(id,request,check(file+".missing"),check(file),
		positionCall({nodeId:"check"}),fauxAssistantMessage("不应提前出现的教学正文"));
	assert.equal(start.replies.length,2);
	assert.deepEqual(start.text,[]);
	assert.equal(start.receipts[0]?.isError,true);
	assert.equal(start.receipts[1]?.isError,false);
	assert.equal(start.jobs.length,1);
	assert.equal(needsContinuation(start.messages),false,"the client must not auto-resume after dispatch");
	assert.doesNotMatch(JSON.stringify(start.receipts[1]?.content),/keep teaching/);
	const plan=await run(id,brief(start.jobs[0]!),positionCall({nodeId:"check"}),positionCall(lesson),
		positionCall(position),positionCall(lesson,planText),fauxAssistantMessage("不应偷偷开讲"));
	assert.deepEqual(plan.text,[planText]);
	assert.deepEqual(plan.receipts.map(m=>m.isError),[true,true,false,true]);
	assert.equal(endsInSectionPlan(plan.messages),true);
	assert.equal(needsContinuation(plan.messages),false,"a rejected same-turn lesson must not cause a client retry");
	assert.deepEqual(derivePlanStatusesLh(tree,plan.messages),derivePlanStatusesLh(tree,original.messages));
	assert.equal(JSON.stringify(plan.messages.slice(0,original.messages.length)),saved);
	assert.equal(indexLearning(plan.messages).rows.at(-1)?.links[0]?.kind,"section-plan");
	const first=await run(id,"继续",positionCall(lesson),fauxAssistantMessage("## 盖革－马斯顿实验\n观察闪烁计数。"));
	assert.equal(endsInSectionPlan(first.messages),false);
	assert.deepEqual(first.receipts.map(m=>m.isError),[false]);
	assert.equal(derivePlanStatusesLh(tree,first.messages).current,"check");
	const index=indexLearning(first.messages);
	assert.equal(index.plans.length,1);
	const links=index.rows.at(-1)!.links;
	assert.deepEqual(links.map(l=>l.kind),["section-plan","lesson"]);
	assert.equal(resolvePassage(index,links[0]!.target)?.text,planText);
	assert.notEqual(links[0]!.target.messageId,links[1]!.target.messageId);
	assert.equal(JSON.stringify(first.messages.slice(0,original.messages.length)),saved);
	assert.equal(first.messages.some(m=>m.role==="toolResult" && ["quiz","explain","ask_user_question"].includes(m.toolName)),false);
});

test("section entry, plain continuation, consent, direct teaching and plan-only are different",()=>{
	for(const q of [request,"开始学习第三节","我们进入 §4","开始下一节吧","跳过测评，直接进入下一节","开始学习 9.4"]) {
		const intent=sectionRequest(q);
		assert.ok(intent.entry,q);
		assert.ok(!intent.direct && !intent.resume,q);
	}
	for(const q of ["继续","好，继续吧","继续讲","按计划继续","开始讲第一单元"]) assert.ok(sectionRequest(q).resume,q);
	for(const q of ["先不继续","为什么要继续？","文中写着“直接开讲”","我不是说直接讲","先别讲，调整计划","不要直接讲","如果我说“继续”呢？"]) {
		const intent=sectionRequest(q);
		assert.ok(!intent.resume && !intent.direct,q);
	}
	assert.ok(sectionRequest("请直接讲第四节").direct);
	assert.ok(sectionRequest("不用等我确认，计划后接着讲").direct);
	assert.ok(!sectionRequest("等我确认后再讲").direct);
	assert.ok(sectionRequest("不要计划，直接讲").skip);
});

test("student questions and automatic messages never authorize the first lesson; editing the plan still pauses",async()=>{
	const id=setup();
	const initial=await run(id,"开始学习第四节",positionCall(position),fauxAssistantMessage(planText));
	assert.ok(endsInSectionPlan(initial.messages));
	const question=await run(id,"这份计划里的角分布是什么意思？",positionCall(lesson),fauxAssistantMessage("只解释术语。"));
	assert.ok(question.receipts[0]!.isError);
	const edit=await run(id,"调整一下第二个单元，先不讲",positionCall(position),fauxAssistantMessage(planText+"修订"));
	assert.ok(endsInSectionPlan(edit.messages));
	const late=await run(id,brief({id:"other",toolCallId:"other",kind:"pdf"} as JobRecord),positionCall(lesson),fauxAssistantMessage("材料已返回。"));
	assert.ok(late.receipts[0]!.isError);
	const loaded=await run(id,"继续。",positionCall(lesson),fauxAssistantMessage("第一单元"));
	assert.equal(loaded.receipts[0]!.isError,false);
});

test("explicit direct lesson still has two separate passages; explicit opt-out adds no plan",async()=>{
	const direct=await run(setup(),"请直接讲第四节",positionCall(lesson),positionCall(position),positionCall(lesson,planText),fauxAssistantMessage("开始实验"));
	assert.deepEqual(direct.receipts.map(m=>m.isError),[true,false,false]);
	assert.deepEqual(indexLearning(direct.messages).rows.at(-1)?.links.map(l=>l.kind),["section-plan","lesson"]);
	assert.equal(endsInSectionPlan(direct.messages),false);
	const skip=await run(setup(),"不用制定计划，直接讲第四节",positionCall(lesson),fauxAssistantMessage("实验"));
	assert.equal(skip.receipts[0]!.isError,false);
	assert.deepEqual(indexLearning(skip.messages).rows.at(-1)?.links.map(l=>l.kind),["lesson"]);
});

test("PDF failure, cancellation, unrelated steer and ordinary lookup respect distinct boundaries",async()=>{
	for(const mode of ["failed","aborted","different"]){
		const id=setup();
		const sent=await run(id,"从这里往下学",tool("pdf",{path:file,question:"范围",purpose:"section-plan"}));
		const job=sent.jobs[0]!;
		const wake=mode==="aborted" ? buildAbortSteer(job) : brief(mode==="failed"?job:{...job,id:"elsewhere"},mode==="failed");
		const raised=await run(id,wake,positionCall(position),fauxAssistantMessage("缺少原页。"));
		assert.equal(raised.receipts[0]!.isError,true);
		assert.ok(!endsInSectionPlan(raised.messages));
	}
	const reference=await run(setup(),"请检查这张图的来源",tool("pdf",{path:file,question:"图号",purpose:"reference"}),fauxAssistantMessage("单独答疑"));
	assert.deepEqual(reference.text,["单独答疑"]);
});

test("continue while the PDF is still running cannot pre-authorize a lesson",async()=>{
	const id=setup();
	const sent=await run(id,request,tool("pdf",{path:file,question:"检查原页",purpose:"section-plan"}));
	const early=await run(id,"继续",positionCall(position),fauxAssistantMessage("原页尚未返回。"));
	assert.equal(early.receipts[0]!.isError,true);
	const ready=await run(id,brief(sent.jobs[0]!),positionCall(position),fauxAssistantMessage(planText));
	assert.ok(endsInSectionPlan(ready.messages));
	assert.equal(derivePlanStatusesLh(tree,ready.messages).current,"prior");
});

test("old lesson only and late-plan-then-lesson remain resumable; changing edition isolates reused IDs",async()=>{
	const old=[...receipt("lesson_position",{nodeId:"check"}),say("# 第1章 §4 实验\n旧讲解")];
	const id=setup(old);
	assert.ok(!(await run(id,"继续",positionCall(lesson),fauxAssistantMessage("接着原课"))).receipts[0]!.isError);
	const existing=setup([...old,...receipt("lesson_position",position),say(planText),...receipt("lesson_position",lesson),say("实验正文")]);
	assert.ok(!(await run(existing,"继续",positionCall(lesson),fauxAssistantMessage("接着原课"))).receipts[0]!.isError);
	const fresh=setup([...old,...receipt("plan_init",{}, {tree,chapter,change:"new",book:"合成原子物理",edition:"二"})]);
	assert.ok((await run(fresh,request,positionCall(lesson),positionCall(position),fauxAssistantMessage(planText))).receipts[0]!.isError);
});

test("old personal overrides stay on disk; new teaching contract is separate from Practice",()=>{
	const dir=path.join(scratch,"data","prompts","teacher");
	fs.mkdirSync(dir,{recursive:true});
	const legacy="在进入或返回地图中的单元时调用 lesson_position({nodeId})。学习者已要求直接讲时，定位后当轮开讲。";
	const p=path.join(dir,"10-planning.md");
	fs.writeFileSync(p,legacy);
	const teacher=composeInstructions("teacher",{"teacher/10-planning.md":true});
	assert.match(teacher,/教材教学 V2\.4/);
	assert.match(teacher,/等学生继续/);
	assert.doesNotMatch(composeInstructions("practice"),/教材教学 V2\.4/);
	assert.equal(fs.readFileSync(p,"utf8"),legacy);
});
