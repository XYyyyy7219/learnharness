/** Manual, metered desktop acceptance. Use only the separate, already signed-in
 * synthetic teaching profile. Never read, export or copy account credentials. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launch, connect } from "puppeteer-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";

const [exeArg,dirArg,phase] = process.argv.slice(2);
assert.ok(["plan","resume","inspect"].includes(phase));
assert.equal(process.env.LH_NAV_REAL_CLASS,phase==="inspect"?"read-only":"approved-synthetic-only");
const profile = path.resolve(process.env.LOCALAPPDATA,"LearnHarness-Navigation-V2-Teaching-QA");
const data = path.join(profile,"data");
const exe = fs.realpathSync(exeArg), dir=path.resolve(dirArg);
assert.match(exe,/LearnHarness-Teaching-V2\.4[\\/]win-unpacked[\\/]LearnHarness\.exe$/);
for(const folder of [profile,data,path.join(data,"chats")]) assert.equal(fs.realpathSync(folder).toLowerCase(),folder.toLowerCase());
assert.ok(!dir.toLowerCase().startsWith(profile.toLowerCase()));
fs.mkdirSync(dir,{recursive:true});
const stateFile=path.join(dir,"test-state.json"), pdf=path.join(dir,"Synthetic-Atomic-Physics.pdf");
const settings=JSON.parse(fs.readFileSync(path.join(data,"settings.json"),"utf8"));
for(const name of ["strong","cheap","vision"]){
	assert.equal(settings.models[name].model.provider,"chatgpt");
	assert.equal(settings.models[name].model.id,"gpt-6.3-astra");
	assert.equal(settings.models[name].thinkingLevel,"medium");
}
const label="合成教材验收 · V2.4";
for(const name of fs.readdirSync(path.join(data,"chats")).filter(f=>f.endsWith(".json"))){
	const record=JSON.parse(fs.readFileSync(path.join(data,"chats",name),"utf8"));
	assert.ok(record.title.startsWith("合成教材验收"),"Unexpected non-fixture chat in preview. Stopped before sending.");
}
process.env.LH_DATA_DIR=data;
const { chatStore }=await import("../src/store/chats.ts");
const {newUserMessage,newMessageId}=await import("../src/core/native-messages.ts");
const {buildProbeHandoffSteer,PROBE_DONE_ACK_TEXT}=await import("../src/core/contracts.ts");
const {indexLearning,resolvePassage}=await import("../src/core/learning-navigation.ts");
const {endsInSectionPlan}=await import("../src/core/native-messages.ts");
const {derivePlanStatusesLh}=await import("../src/core/contracts/plan.ts");
const entry="别测评了，有点力竭了，我们开始下一节吧";
async function makeBook(){
	const chrome=await launch({executablePath:path.join(process.env.ProgramFiles,"Google","Chrome","Application","chrome.exe"),headless:true,
		args:["--disable-background-networking","--no-first-run","--disable-sync","--no-default-browser-check"]});
	try {
		const page=await chrome.newPage();
		const pages=Array.from({length:33},(_,i)=>"合成练习册 · 第一章　散射与测量（演示版）<br>保留页 "+(i+1));
		pages[0]="合成练习册 · 散射与测量（演示版）<br>第一章<br>§3 散射公式　18<br>§4 卢瑟福公式的实验验证　19<br>§5 模型的局限　21";
		pages[29]="第1章 §3 散射公式<br>理想薄靶和单次散射条件下，单位立体角计数与 sin⁻⁴(θ/2) 成正比。印刷第18页。";
		pages[30]="第1章 §4 卢瑟福公式的实验验证<br>（1）角分布实验<br>固定入射能量与靶箔，改变探测器角度，在相同时间内记录相同小立体角的粒子数。薄靶、单次散射且忽略背景。本节只用合成数据，不涉及真实史料。90° 处计数为 160，60° 处为 640。以计数比检验预言。<br>印刷第19页。";
		pages[31]="（2）用最近距离估计核大小<br>正对靶核入射，忽略反冲。令初动能等于最近处的库仑势能，得到最近距离。公式在此尺度仍与实验相符，只能给出大小的上限。<br>印刷第20页。";
		pages[32]="（3）近似条件<br>小角时电子屏蔽不可忽略。例题 4.1　用第19页数据比较计数比并说明检验条件。本节无插图。<br>§5 模型的局限<br>本节另讨论稳定性问题。<br>印刷第21页。";
		await page.setContent("<meta charset=utf-8><style>section{break-after:page;font:20px/2 'Microsoft YaHei'}</style>"+pages.map(s=>"<section>"+s+"</section>").join(""));
		await page.pdf({path:pdf,format:"A4",margin:{top:"20mm",left:"15mm",right:"15mm"}});
	} finally {await chrome.close();}
}

function seed(){
	const id=chatStore.createChat(label).id;
	const say=text=>({...fauxAssistantMessage(text),id:newMessageId()});
	function call(name,args,details,text=JSON.stringify(details)){
		const msg={...fauxAssistantMessage(fauxToolCall(name,args),{stopReason:"toolUse"}),id:newMessageId()};
		return [msg,{id:newMessageId(),role:"toolResult",toolName:name,toolCallId:msg.content[0].id,content:[{type:"text",text}],details,isError:false,timestamp:Date.now()}];
	}
	const tree={nodes:[{id:"formula",title:"第1章 §3 散射公式"},{id:"verification",title:"第1章 §4 卢瑟福公式的实验验证"},{id:"limits",title:"第1章 §5 模型的局限"}],edges:[],version:1};
	const args={mermaid:"graph TD\n"+tree.nodes.map(n=>n.id+"["+n.title+"]").join("\n")};
	const spec=path.relative(os.homedir(),pdf).split(path.sep).join("/");
	const prior={nodeId:"formula"};
	const messages=[
		newUserMessage("请按我的自编合成练习册系统学习第一章，讲解以原页为准。PDF 在主目录下 "+spec+" 。目录为 §3 散射公式、§4 卢瑟福公式的实验验证（印刷第19–21页，PDF第31–33页）、§5 模型的局限。现在学到 §3。"),
		...call("probe_done",{assessment:{strands:[{strand:"库仑力",assessment:"尚未检验"}],summary:"第一章 §3"}},{ok:true},PROBE_DONE_ACK_TEXT),
		buildProbeHandoffSteer(id,true),
		...call("plan_init",args,{ok:true,tree},JSON.stringify({ok:true,nodeIds:tree.nodes.map(n=>n.id)})),
		...call("lesson_position",prior,{ok:true,...prior}),
		say("# 第1章 §3 散射公式\n在薄靶单次散射近似下，单位立体角计数正比于 $\\sin^{-4}(\\theta/2)$。"),
		...Array.from({length:25},(_,i)=>[newUserMessage("§3 练习 "+(i+1)+"，角度 "+(20+5*i)+"° 时应把哪个角放进正弦？"),say("代入半角 "+(10+2.5*i)+"°，只比较相同实验条件下的单位立体角计数。")]).flat(),
		newUserMessage("§3 做完了，请补充多参数计数比和薄靶条件。"),
		say("§3 原成绩 35/40。多参数计数比和薄靶条件已补讲，尚未独立验证。接下来可以做补充测评。下一节是 §4，原页尚未阅读。"),
	];
	chatStore.saveTree(id,tree);
	chatStore.saveMessages(id,messages);
	return {id,prefix:messages.length};
}
if(phase==="plan"&&!fs.existsSync(stateFile)){
	await makeBook();
	fs.writeFileSync(stateFile,JSON.stringify(seed()),{flag:"wx"});
}
const state=JSON.parse(fs.readFileSync(stateFile,"utf8"));
const {id,prefix}=state;
const initial=chatStore.getChat(id);
assert.equal(initial?.title,label);
const prior=initial.messages.slice(0,prefix);
const originalStatus=derivePlanStatusesLh(initial.tree,prior);
const existing=initial.messages.slice(prefix).filter(m=>m.role==="user");
if(phase==="plan")assert.equal(existing.length,0);
if(phase==="resume"){assert.equal(existing.length,1);assert.ok(endsInSectionPlan(initial.messages));}
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(LH_|ELECTRON_RUN_AS_NODE|OPENAI_|ANTHROPIC_)/i.test(k)));
const child=spawn(exe,["--user-data-dir="+profile,"--remote-debugging-address=127.0.0.1","--remote-debugging-port=0",
	"--disable-backgrounding-occluded-windows","--disable-renderer-backgrounding"],{cwd:path.dirname(exe),env,windowsHide:true,stdio:"ignore"});
const exit=once(child,"exit");
async function until(fn,timeout=45000){
	const end=Date.now()+timeout;
	while(Date.now()<end){const value=await fn();if(value)return value;await delay(750);}
	throw Error("Timed out waiting for isolated classroom");
}
let browser,page;
try {
	const ws=await until(async()=>{
		try{
			const port=Number(fs.readFileSync(path.join(profile,"DevToolsActivePort"),"utf8").split(/\r?\n/)[0]);
			const target=await fetch("http://127.0.0.1:"+port+"/json/version").then(r=>r.json());
			if(/^ws:\/\/127\.0\.0\.1:\d+\//.test(target.webSocketDebuggerUrl))return target.webSocketDebuggerUrl;
		}catch{}
	});
	browser=await connect({browserWSEndpoint:ws,defaultViewport:null});
	page=await until(async()=>(await browser.pages()).find(p=>p.url().startsWith("http://127.0.0.1:")));
	await (await page.createCDPSession()).send("Emulation.setFocusEmulationEnabled",{enabled:true});
	await page.setViewport({width:1480,height:1250});
	await page.goto(new URL("/chat/"+id,page.url()).href,{waitUntil:"domcontentloaded"});
	await page.waitForSelector('[data-testid="outline-chip"]');
	const read=async()=>page.evaluate(async id=>fetch("/api/chats/"+id).then(r=>r.json()),id);
	assert.equal((await read()).title,label);
	if(phase!=="inspect"){
		console.log("Sending only",phase==="plan"?entry:"继续");
		const status=await page.evaluate(async({id,text})=>{
			const res=await fetch("/api/chat",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chatId:id,input:{type:"text",text}})});
			await res.text(); return res.status;
		},{id,text:phase==="plan"?entry:"继续"});
		assert.ok(status>=200&&status<300,"POST failed "+status);
	}
	let prev="";
	const record=await until(async()=>{
		const r=await read();
		const delta=r.messages.slice(initial.messages.length);
		const summary=delta.map(m=>m.toolName??m.customType??m.stopReason??m.role).join(" ");
		if(summary!==prev){console.log("Events",summary);prev=summary;}
		if(!r.turnInFlight&&(r.turnError||delta.some(m=>m.role==="assistant"&&["error","aborted"].includes(m.stopReason))))throw Error("Preview returned a turn error");
		const pending = new Set();
		for(const m of delta){
			if(m.role==="toolResult"&&m.toolName==="pdf"&&!m.isError)pending.add(m.toolCallId);
			if(m.customType==="subagent-steer"||m.customType==="subagent-abort")pending.delete(m.details.toolCallId);
		}
		return !r.turnInFlight&&!pending.size&&(phase==="inspect"||delta.some(m=>m.role==="assistant"&&m.stopReason==="stop")||endsInSectionPlan(r.messages))&&r;
	},360000);
	const delta=record.messages.slice(prefix);
	const index=indexLearning(record.messages);
	const row=index.rows.find(r=>r.title.includes("§4"));
	const positions=row?.links??[];
	const ids=new Set(delta.map(m=>m.id));
	const passages=[...index.passages.values()].filter(p=>ids.has(p.messageId));
	const events=delta.map(m=>m.role==="toolResult"?m.toolName+(m.isError?" rejected":""):m.customType??m.stopReason??m.role);
	const result={model:delta.find(m=>m.role==="assistant")?.model,effort:delta.find(m=>m.role==="assistant")?.thinkingLevel,
		events,priorMessages:prefix,positions:positions.map(l=>[l.kind,l.title]),passages:passages.map(p=>p.text),paused:endsInSectionPlan(record.messages)};
	fs.writeFileSync(path.join(dir,phase+".json"),JSON.stringify(result,null,2));
	console.log("Observed",JSON.stringify({...result,passages:result.passages.length}));
	assert.equal(JSON.stringify(record.messages.slice(0,prefix)),JSON.stringify(prior),"Previous record changed");
	assert.deepEqual(record.tree,initial.tree);
	assert.equal(index.plans.length,1);
	const route=positions.find(l=>l.kind==="section-plan");
	const lecture=positions.find(l=>l.kind==="lesson");
	assert.ok(route);
	assert.equal(passages[0]?.partId,route.target.partId);
	assert.match(passages[0].text,/教学单元.*要弄清的问题.*学到什么程度/);
	const returned=delta.findIndex(m=>m.customType==="subagent-steer"&&m.details?.kind==="pdf"&&m.details?.result?.pagesRead?.length);
	assert.ok(returned>0);
	const dispatched=delta.findIndex(m=>m.role==="toolResult"&&m.toolName==="pdf"&&!m.isError);
	assert.ok(dispatched>=0&&dispatched<returned);
	assert.ok(!delta.slice(dispatched+1,returned).some(m=>m.role==="assistant"),"Unexpected client auto-continuation");
	if(phase==="plan"){
		assert.equal(positions.length,1);
		assert.equal(passages.length,1);
		assert.ok(result.paused);
		assert.deepEqual(derivePlanStatusesLh(record.tree,record.messages),originalStatus);
	}else if(phase==="resume"){
		assert.ok(lecture);
		assert.equal(result.paused,false);
		assert.equal(positions.filter(l=>l.kind==="section-plan").length,1);
		assert.notEqual(route.target.messageId,lecture.target.messageId);
		assert.equal(derivePlanStatusesLh(record.tree,record.messages).current,"verification");
	}
	await page.reload({waitUntil:"domcontentloaded"});
	const chip='[data-testid="outline-chip"]';
	await page.waitForSelector(chip);
	await delay(1250);
	for(const l of [route,lecture].filter(Boolean)){
		assert.ok(resolvePassage(index,l.target));
		await page.click(chip);
		await page.waitForFunction(key=>Array.from(document.querySelectorAll("aside [data-link-id]")).some(el=>el.dataset.linkId===key),{},l.id);
		const testId=await page.evaluate(key=>{
			const el=Array.from(document.querySelectorAll("aside [data-link-id]")).find(el=>el.dataset.linkId===key);
			el.click();return el.dataset.testid;
		},l.id);
		assert.equal(testId,l===route?"section-title":"lesson-title");
		await page.waitForFunction(key=>Array.from(document.querySelectorAll(".lh-source-highlight")).some(el=>el.dataset.readingKey===key),{},l.target.partId);
		await delay(600);
		await page.screenshot({path:path.join(dir,l===route?"plan.png":"first-lesson.png")});
	}
	const after=await read();
	for(const field of ["messages","turns","tree","learningOutline"])assert.ok(JSON.stringify(after[field])===JSON.stringify(record[field]),field+" changed by browsing");
	console.log("Verified selection, scope, stable history and read-only navigation");
}finally{
	await page?.close().catch(()=>{});browser?.disconnect();
	await Promise.race([exit,delay(6000,null,{ref:false})]);
}
