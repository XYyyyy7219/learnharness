import assert from "node:assert/strict";
import { test, after } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LhMessage } from "../src/core/native-messages.ts";
import { accumulateOutline, indexLearning, planBindings, planTargets, resolvePassage, validOutline, type LearningOutline } from "../src/core/learning-navigation.ts";
import { derivePlanStatusesLh, derivePlanStatuses } from "../src/core/contracts/plan.ts";
import { chapterScope, sectionPlan, sectionVersions, lessonLabel } from "../src/core/navigation-structure.ts";
import { editOutline } from "../src/core/outline-edit.ts";
import { learningEvidence } from "../src/core/learning-evidence.ts";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-navigation-v2-"));
process.env.LH_DATA_DIR = scratch;
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const { chatStore, updateLearningOutline } = await import("../src/store/chats.ts");

function say(id: string, text: string): LhMessage {
	return { role: "assistant", id, content: [{ type:"text",text }], stopReason:"stop",timestamp:1 } as LhMessage;
}
function tool(id: string, name: string, args: object, detail: object) {
	return [{role:"assistant",id,stopReason:"toolUse",timestamp:1,content:[{type:"toolCall",id:name,name,arguments:args}]},
		{role:"toolResult",id:"result-"+id,toolCallId:name,toolName:name,content:[],timestamp:1,isError:false,details:{ok:true,...detail}}] as LhMessage[];
}
const title="第1章 §3 卢瑟福散射公式";
const base={intro:title,geo:"§3 单粒子建模",angle:"§3 速度积分",other:"第1章 §4 实验验证"};
function plan(id:string, map:Record<string,string>,extra:object={}) {
	return tool(id,"plan_init",{}, {tree:{version:1,nodes:Object.entries(map).map(([id,title])=>({id,title})),edges:[]},...extra});
}
function at(id:string,nodeId:string,body:string,meta:object={}) {
	return [...tool("p-"+id,"lesson_position",{nodeId,...meta},{nodeId,...meta}),say(id,body)];
}
const start=[...plan("a",base),...at("overview","intro","# 第 1 章 §3「卢瑟福散射公式」｜学习计划"),
	...at("geometry","geo","## 入射几何"),...at("geometry2","geo","## 继续"),...at("angle","angle","## 速度积分")];
const extended={...base,geo:"§3 入射几何",ratio:"§3 补充一：多参数计数比",integral:"§3 补充二：角区间截面",thin:"§3 补充三：薄靶与重叠估算"};
const log=[...start,...plan("b",extended),...at("ratio","ratio","## §3 补充一"),...at("integral","integral","## §3 补充二"),...at("thin","thin","## §3 补充三")];
const index=indexLearning(log);
const output=accumulateOutline(undefined,index);

test("legacy edited §3 keeps every ID, custom title, physical page and answer while restoring independent lesson captions",()=>{
	const [row]=output.rows;
	assert.equal(output.rows.length,1);
	const old:LearningOutline={version:1,revision:26,rows:row!.links.map(({title:caption,kind,...l},i)=>({
		id:l.id,chapter:i<4?"第1章":"未标明章节",title:i<4?"我的散射":Object.values(extended)[i]!,links:[l],
	}))};
	old.rows[0]!.links=old.rows.slice(0,4).flatMap(r=>r.links);
	old.rows.splice(1,3);
	old.rows[0]!.links.reverse();
	const source=old.rows[0]!.links[0]!;
	source.pages=[];
	source.evidence=[{axis:"B",answerId:"old",signature:"1:0",support:"H1"}];
	const before=JSON.stringify(old);
	const migrated=accumulateOutline(old,index);
	assert.equal(JSON.stringify(old),before);
	assert.equal(migrated.rows.length,1);
	const section=migrated.rows[0]!;
	assert.equal(section.title,"我的散射");
	assert.equal(sectionPlan(section)?.target.messageId,"overview");
	assert.equal(section.links[0]!.target.messageId,"angle");
	assert.deepEqual(section.links[0]!.evidence,source.evidence);
	assert.deepEqual(section.links[0]!.pages,[]);
	assert.equal(section.links[6]!.title,"补充三：薄靶与重叠估算");
	assert.equal(section.links[1]!.title,"单粒子建模");
	assert.notEqual(lessonLabel(section,section.links[1]!),lessonLabel(section,section.links[2]!));
	assert.deepEqual(accumulateOutline(migrated,index),migrated);
	assert.deepEqual(section.links.map(l=>l.id),old.rows.flatMap(r=>r.links.map(l=>l.id)));
});

test("revisions inherit only earlier surviving bindings, never across chapters, removed nodes or new editions",()=>{
	assert.deepEqual(index.plans.map(p=>p.revision),[1,2]);
	assert.equal(planTargets(index,output,index.plans[0]).has("thin"),false);
	assert.equal(planTargets(index,output,index.activePlan).get("geo")?.messageId,"geometry");
	for (const tail of [
		plan("ten",{geo:"第10章 §3 单粒子建模",intro:"第10章 §3 另一本教材"}),
		plan("new",extended,{change:"new"}),
		[...plan("cut",{intro:title},{change:"revise"}),...plan("back",base,{change:"revise"})],
	]) {
		const i=indexLearning([...log,...tail]);
		assert.equal(planTargets(i,accumulateOutline(output,i),i.activePlan).has("geo"),false);
	}
	const next=indexLearning([...log,...plan("ten",{geo:"第10章 §3 运动学"}),...at("new","geo","新章")]);
	assert.equal(planTargets(next,accumulateOutline(output,next),next.activePlan).get("geo")?.messageId,"new");
	assert.equal(planTargets(next,output,next.plans[0]).get("geo")?.messageId,"geometry");
});

test("explicit plans, lesson, supplement, assessment and review keep different targets, plans alone grant no coverage",()=>{
	const chapter="第一章",section="§3 卢瑟福散射公式";
	const head=[...plan("c",{s:"卢瑟福散射"},{chapter,change:"new"}),
		...at("chapter","s","全章教学安排",{chapter,kind:"chapter-plan"}),
		...at("section","s","这一节的计划",{chapter,section,kind:"section-plan"})];
	const before=indexLearning(head);
	assert.equal(learningEvidence(head,before,accumulateOutline(undefined,before)).sections[0]!.sources.length,0);
	assert.equal(planTargets(before,accumulateOutline(undefined,before),before.activePlan).size,0);
	const messages=[...head,...["lesson","supplement","assessment","review"].flatMap(kind=>at(kind,"s","内容",{chapter,section,kind,title:"主题-"+kind}))];
	const i=indexLearning(messages),o=accumulateOutline(undefined,i);
	assert.equal(o.chapters?.[0]?.target.messageId,"chapter");
	assert.equal(sectionPlan(o.rows[1]!)?.target.messageId,"section");
	assert.equal(planTargets(i,o,i.activePlan).get("s")?.messageId,"lesson");
	assert.deepEqual(o.rows[1]!.links.map(l=>l.target.messageId),["section","lesson","supplement","assessment","review"]);
	assert.equal(learningEvidence(messages,i,o).sections[0]!.sources.length,2);
	assert.equal(i.current,o.rows[1]!.links.at(-1)?.id);
});

test("V1 full chapter + route in one message, decimal subheadings and unresolved contexts",()=>{
	const both="# 第 1 章 原子的位形\n\n## 本章阅读顺序\n"+"一\n".repeat(20)+"## §3 卢瑟福散射公式 · 本节路线";
	const i=indexLearning([...plan("one",base),...at("both","geo",both)]);
	assert.equal(i.chapters[0]?.target.messageId,"both");
	assert.equal(sectionPlan(i.rows[0]!)?.target.messageId,"both");
	const j=indexLearning([...plan("nine",{s:"9.1 基本原理",u:"干涉条纹"}),...at("nine-a","u","# 第九章 狭义相对论\n\n## §9.1.1 经典理论的危机")]);
	assert.equal(j.rows[0]?.title,"9.1 基本原理");
	const k=indexLearning([...plan("ambiguous",{s:"第1章 §3 A",v:"第2章 §3 B",u:"§3 补充"}),...at("maybe","u","没有章节")]);
	assert.equal(k.rows[0]?.chapter,"未标明章节");
	assert.equal(sectionPlan(k.rows[0]!),undefined);
});

test("a combined route and lecture remains one real lecture and one target, without promoting a plain introduction",()=>{
	const stage="\n\n## 当前位置：看观测数据";
	const text="# 第 1 章 §3 卢瑟福散射公式\n**阅读范围**：第12页。\n本节先读原文，再看图。节末合在一起测。";
	const msg=[...plan("three",base),...at("combined","intro",text+stage),...at("ordinary","geo","## §3 讲解"+stage)];
	const i=indexLearning(msg),o=accumulateOutline(undefined,i);
	assert.equal(sectionPlan(o.rows[0]!)?.overview,true);
	assert.equal(o.rows[0]!.links[0]!.title,"看观测数据");
	assert.equal(o.rows[0]!.links[1]!.overview,undefined);
	assert.deepEqual(learningEvidence(msg,i,o).sections[0]!.sources.map(l => l.target.messageId),["combined","ordinary"]);
	const moved=editOutline(o,i,{type:"arrange",into:o.rows[0]!.id,links:[o.rows[0]!.links[0]!.id]},"new")!;
	assert.equal(moved.rows[0]!.links[0]!.target.messageId,"ordinary");
	assert.deepEqual(editOutline(moved,i,{type:"chronological",id:o.rows[0]!.id},"new")!.rows[0]!.links,o.rows[0]!.links);
});

test("conflicting chapters remain unresolved and explicit revisions retain stable unnumbered nodes",()=>{
	const first=[...plan("p",{s:"速度"},{chapter:"第1章"}),...at("original","s","开讲",{chapter:"第1章",section:"§1 运动"})];
	const i=indexLearning([...first,...plan("q",{s:"速度与位移"},{chapter:"第一章",change:"revise"})]);
	assert.equal(planTargets(i,accumulateOutline(undefined,i),i.activePlan).get("s")?.messageId,"original");
	const bad=indexLearning([...first,...at("wrong","s","继续",{chapter:"第2章",section:"§1 运动"})]);
	assert.equal(bad.rows.at(-1)?.chapter,"未标明章节");
	assert.equal(bad.rows.at(-1)?.group,undefined);
});

test("reorder, split, merge, hide and undo survive a reopen without touching teaching records",()=>{
	const chat=chatStore.createChat("隔离");
	chatStore.saveMessages(chat.id,log);
	const before=chatStore.getChat(chat.id)!;
	const original=before.learningOutline!,row=original.rows[0]!,link=row.links[1]!;
	const move={type:"arrange",into:row.id,links:[link.id]} as const;
	const one=updateLearningOutline(chat.id,0,{...move,links:[link.id]})!;
	assert.equal(one.rows[0]!.links.at(-1)?.id,link.id);
	const two=updateLearningOutline(chat.id,1,{type:"undo"})!;
	assert.deepEqual(two.rows,original.rows);
	assert.equal(updateLearningOutline(chat.id,2,{type:"undo"}),undefined);
	const three=updateLearningOutline(chat.id,2,{type:"link",id:row.id,linkId:link.id,kind:"lesson",title:"自定义",hidden:true})!;
	assert.equal(three.rows[0]!.links[1]!.hidden,true);
	const four=updateLearningOutline(chat.id,3,{...move,links:[link.id,row.links[2]!.id],split:"几何"})!;
	assert.equal(four.rows.length,2);
	const reopened=accumulateOutline(chatStore.getChat(chat.id)?.learningOutline,index);
	assert.deepEqual(reopened.rows[1]?.links.map(l=>l.title),["自定义","单粒子建模"]);
	assert.equal(planTargets(index,reopened,index.activePlan).get("geo")?.messageId,"geometry");
	const merged=updateLearningOutline(chat.id,4,{type:"merge",id:four.rows[1]!.id,into:row.id})!;
	assert.equal(merged.rows[0]!.links.length,7);
	assert.deepEqual(chatStore.getChat(chat.id),{...before,learningOutline:merged});
	assert.equal(editOutline(original,index,{...move,links:[link.id,link.id]},"x"),undefined);
	assert.equal(editOutline(original,index,{...move,links:["unknown"]},"x"),undefined);
	assert.equal(validOutline({...original,chapters:[null]}),false);
	const changed=indexLearning(log.map(m=>m.id==="overview"?say(m.id,"编辑后的计划"):m));
	assert.equal(resolvePassage(changed,sectionPlan(accumulateOutline(merged,changed).rows[0]!)?.target),undefined);
});

test("teacher has V2.3 with an enabled existing personal slot, Practice does not",async()=>{
	const {composeInstructions}=await import("../src/agent/teacher-agent.ts");
	fs.mkdirSync(path.join(scratch,"prompts","teacher"),{recursive:true});
	fs.writeFileSync(path.join(scratch,"prompts","teacher","10-planning.md"),"自定规划要求");
	const system=composeInstructions("teacher",{"teacher/10-planning.md":true});
	assert.match(system,/自定规划要求/);
	assert.match(system,/教材教学 V2\.3/);
	assert.match(system,/section-plan/);
	assert.doesNotMatch(composeInstructions("practice",{}),/教材教学 V2\.3/);
});

test("03.01-09 textbook editions isolate reused chapter names, teaching numbers never trump explicit §3",()=>{
	const chapter="第1章",section="§3 散射",book="原子物理";
	for(const label of ["第1章 §3 散射","§3.1 入射几何","§3．1 入射几何"]){
		const msg=[...plan("a",{s:label},{chapter,book,edition:"初版",change:"new"}),
			...at("first","s","## §3.1 单粒子建模",{chapter,section,kind:"lesson",title:"单粒子建模"}),
			...plan("b",{s:label},{chapter,book,edition:"二版",change:"revise"}),
			...at("next","s","## §3.1 碰撞参数",{chapter,section,kind:"lesson",title:"碰撞参数"})];
		const i=indexLearning(msg),o=accumulateOutline(undefined,i);
		assert.deepEqual(o.rows.map(r=>r.chapter),[chapter,chapter]);
		assert.deepEqual(o.rows.map(r=>r.edition),["初版","二版"]);
		assert.notEqual(chapterScope(o.rows[0]!),chapterScope(o.rows[1]!));
		assert.equal(i.activePlan?.revision,1);
		assert.equal(planTargets(i,o,i.activePlan).get("s")?.messageId,"next");
		assert.equal(planTargets(i,o,i.plans[0]).get("s")?.messageId,"first");
	}
	const i=indexLearning([...plan("a",base),...at("amb","geo","# 第三章 §1 碰撞参数",{chapter,section})]);
	assert.equal(i.rows[0]?.chapter,"未标明章节");
	const j=indexLearning([...plan("a",{s:"第一章 第三节 散射"}),...at("main","s","# 第一章 第三节 散射"),
		...at("add","s","## §3 补充")]);
	assert.equal(j.rows.length,1);
});

test("04.05 04.06 08.09 11.08 initial plan survives reordered Preview 1, explicit default, hides, writes and merge",()=>{
	const chapter="第1章",section="§3 散射";
	const msg=[...start,...at("second","intro","修订",{chapter,section,kind:"section-plan",title:"路线修订"})];
	const i=indexLearning(msg),o=accumulateOutline(undefined,i),first=o.rows[0]!,latest=first.links.at(-1)!;
	const moved=editOutline(o,i,{type:"arrange",into:first.id,before:first.links[0]!.id,links:[latest.id]},"tmp")!;
	assert.equal(sectionPlan(moved.rows[0]!)?.target.messageId,"overview");
	const preview=JSON.parse(JSON.stringify(moved)) as LearningOutline;
	delete preview.structure;
	for(const l of preview.rows[0]!.links) delete l.order;
	const migrated=accumulateOutline(preview,i);
	assert.deepEqual(sectionVersions(migrated.rows[0]!).map(l=>l.target.messageId),["overview","second"]);
	const choice={type:"link",id:first.id,linkId:latest.id,title:"自定",kind:"section-plan",preferred:true} as const;
	const changed=editOutline(migrated,i,choice,"x")!;
	const saved=accumulateOutline(JSON.parse(JSON.stringify(changed)),i);
	assert.equal(sectionPlan(saved.rows[0]!)?.target.messageId,"second");
	const hidden=editOutline(saved,i,{...choice,hidden:true},"x")!;
	assert.equal(sectionPlan(hidden.rows[0]!)?.target.messageId,"overview");
	assert.deepEqual(accumulateOutline(migrated,i),migrated);
	const split=editOutline(o,i,{type:"arrange",links:[latest.id],into:first.id,split:"余下计划"},"x")!;
	const merged=editOutline(split,i,{type:"merge",id:first.id,into:"x"},"y")!;
	assert.equal(sectionPlan(merged.rows[0]!)?.target.messageId,"overview");
});

test("05.05 10.04 plans are independent of visited status in native, projected and directory views",()=>{
	const loc={chapter:"第1章",kind:"section-plan"};
	const msg=[...plan("a",base),...at("p1","intro","第一份路线",{...loc,section:"§3 散射"}),
		...at("p2","other","第二份路线",{...loc,section:"§4 验证"})];
	const i=indexLearning(msg);
	assert.equal(i.current,undefined);
	assert.equal(i.activePlan?.current,null);
	assert.equal(i.activePlan?.visited.size,0);
	assert.deepEqual(derivePlanStatusesLh(i.activePlan!.tree,msg),{current:null,visited:new Set()});
	const projected=[{parts:[{type:"tool-lesson_position",state:"output-available",output:{ok:true,nodeId:"intro",...loc}}]}];
	assert.equal(derivePlanStatuses(i.activePlan!.tree,projected).current,null);
	const j=indexLearning([...start,...msg.slice(2)]);
	assert.equal(j.current,indexLearning(start).current);
	assert.equal(j.activePlan?.current,"angle");
	assert.equal(j.activePlan?.visited.has("other"),false);
	const k=indexLearning([...msg,...at("actual","other","开讲",{...loc,section:"§4 验证",kind:"lesson",title:"观测"})]);
	assert.equal(k.activePlan?.current,"other");
	assert.equal(k.rows.at(-1)?.links.at(-1)?.target.messageId,"actual");
});

test("06.04 all and only real teaching choices survive revisions and manual reorder",()=>{
	const msg=[...log,...at("bonus","geo","补充一",{kind:"supplement",title:"几何细节"}),
		...at("quiz","geo","测评",{kind:"assessment",title:"计算"}),...at("end","geo","回顾",{kind:"review"})];
	const i=indexLearning(msg),o=accumulateOutline(undefined,i);
	o.rows[0]!.links.reverse();
	const {choices,targets}=planBindings(i,o,i.activePlan);
	assert.deepEqual(choices.get("geo")?.map(l=>l.target.messageId),["geometry","geometry2","bonus"]);
	assert.equal(targets.get("geo")?.messageId,"geometry");
	assert.equal(choices.has("intro"),false);
	assert.equal(planBindings(i,o,i.plans[0]).choices.get("geo")?.length,2);
	const l=choices.get("geo")![0]!;
	assert.match(lessonLabel(o.rows[0]!,l),/第1次/);
	const changed=indexLearning(msg.map(m=>m.id==="geometry"?say("geometry","edited"):m));
	assert.equal(planBindings(changed,o,changed.activePlan).choices.get("geo")?.length,2);
});

test("02.07 10.02 skip handoffs, prefer precise titles over numbering, preserve user changes after new lectures",()=>{
	const msg=[...plan("generic",{s:"第1章 §3 讲解 2"}),...tool("call","lesson_position",{nodeId:"s"},{nodeId:"s"}),
		say("wait","好，我们继续。"),say("actual","# 反冲修正")];
	const i=indexLearning(msg),o=accumulateOutline(undefined,i),row=o.rows[0]!,l=row.links[0]!;
	assert.equal(l.title,"反冲修正");
	assert.equal(l.target.messageId,"actual");
	const edited=editOutline(o,i,{type:"link",id:row.id,linkId:l.id,title:"我改的",kind:"lesson",hidden:true},"x")!;
	const n=indexLearning([...msg,...at("extra","s","估算薄靶概率")]);
	const after=accumulateOutline(edited,n);
	assert.deepEqual(after.rows[0]!.links.map(link=>link.title),["我改的","估算薄靶概率"]);
	assert.equal(after.rows[0]!.links[0]!.hidden,true);
	assert.equal(validOutline({...o,structure:2}),false);
});

test("07.05-11 chapter, row and batch operations preserve independently resolvable links",()=>{
	const msg=[...log,...at("four","other","测量"),...plan("chapter-ten",{x:"10.1 热力学系统"}),...at("ten","x","系统")];
	const i=indexLearning(msg),o=accumulateOutline(undefined,i);
	const [a,b,c]=o.rows as [typeof o.rows[number],typeof o.rows[number],typeof o.rows[number]];
	const reordered=editOutline(o,i,{type:"chapter",id:c.id,into:a.id},"x")!;
	assert.deepEqual(reordered.rows.map(r=>r.id),[c.id,a.id,b.id]);
	const placed=editOutline(reordered,i,{type:"place",id:b.id,into:c.id},"x")!;
	assert.equal(chapterScope(placed.rows[0]!),chapterScope(c));
	const batch=a.links.slice(-3).map(l=>l.id);
	const moved=editOutline(placed,i,{type:"arrange",links:batch,into:c.id},"x")!;
	const rebuilt=accumulateOutline(moved,i);
	assert.deepEqual(rebuilt.rows.find(r=>r.id===c.id)?.links.slice(-3).map(l=>l.id),batch);
	assert.equal(rebuilt.rows.flatMap(r=>r.links).filter(l=>resolvePassage(i,l.target)).length,9);
	assert.equal(planTargets(i,rebuilt,i.activePlan).get("x")?.messageId,"ten");
});

test("07.15 stale undo after appended teaching cannot restore an earlier snapshot",()=>{
	const chat=chatStore.createChat("undo");
	chatStore.saveMessages(chat.id,log);
	const r=chatStore.getChat(chat.id)!.learningOutline!.rows[0]!;
	assert.ok(updateLearningOutline(chat.id,0,{type:"save",id:r.id,title:"我的目录",chapter:r.chapter}));
	chatStore.saveMessages(chat.id,[...log,...at("added","geo","晚到的新课")]);
	assert.equal(updateLearningOutline(chat.id,1,{type:"undo"}),undefined);
	assert.equal(chatStore.getChat(chat.id)!.learningOutline!.rows[0]!.links.at(-1)!.target.messageId,"added");
});

test("07.04–12 chapter headings stay separate from movable sections; explicit repairs and unbinding persist",()=>{
	const msg=[...plan("a",base),
		...at("chapter","intro","全章",{chapter:"第一章",kind:"chapter-plan"}),
		...at("x","geo","单粒子建模",{chapter:"第1章",kind:"lesson",section:"§3 散射"}),
		...at("y","other","测量与验证",{chapter:"第一章",kind:"lesson",section:"§4 实验"}),
		...plan("b",{geo:"10.1 热力学系统"}),...at("z","geo","新书")];
	const i=indexLearning(msg),o=accumulateOutline(undefined,i);
	const [head,a,b,c]=o.rows as [typeof o.rows[number],typeof o.rows[number],typeof o.rows[number],typeof o.rows[number]];
	assert.equal(chapterScope(a),chapterScope(head));
	assert.equal(chapterScope(a),chapterScope(b));
	assert.equal(editOutline(o,i,{type:"move",id:a.id,by:-1},"r"),undefined);
	assert.equal(editOutline(o,i,{type:"move",id:b.id,by:1},"r"),undefined);
	assert.equal(editOutline(o,i,{type:"merge",id:a.id,into:head.id},"r"),undefined);
	assert.equal(editOutline(o,i,{type:"arrange",links:[a.links[0]!.id],into:head.id},"r"),undefined);
	const after=editOutline(o,i,{type:"place",id:a.id,into:b.id,after:true},"r")!;
	assert.deepEqual(after.rows.map(r=>r.id),[head.id,b.id,a.id,c.id]);
	const last=editOutline(o,i,{type:"chapter",id:a.id,into:c.id,after:true},"r")!;
	assert.deepEqual(last.rows.map(r=>r.id),[c.id,head.id,a.id,b.id]);
	const fix={type:"save" as const,id:a.id,title:a.title,chapter:a.chapter,linkId:a.links[0]!.id};
	assert.equal(editOutline(o,i,{...fix,planId:"missing",nodeId:"geo"},"r"),undefined);
	const clean=editOutline(o,i,{...fix,detachNode:true},"r")!;
	assert.equal(planTargets(i,clean,i.plans[0]).has("geo"),false);
	const rebind=editOutline(clean,i,{...fix,planId:i.plans[0]!.id,nodeId:"angle"},"r")!;
	const reopened=accumulateOutline(JSON.parse(JSON.stringify(rebind)),i);
	assert.equal(planTargets(i,reopened,i.plans[0]).get("angle")?.messageId,"x");
	assert.equal(planTargets(i,reopened,i.activePlan).get("geo")?.messageId,"z");
	assert.equal(sectionPlan(reopened.rows[1]!),undefined);
	assert.equal(i.current,c.links[0]!.id);
});
