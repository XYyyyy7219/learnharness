/** Opt-in acceptance exercise. Only a dedicated, user-signed-in preview
 * profile may be used. No credentials, personal chats or provider settings are
 * imported. Supply one or more named exercises explicitly, never run in CI. */
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { connect } from "puppeteer-core";
import { indexLearning, accumulateOutline, resolvePassage } from "../src/core/learning-navigation.ts";
const [exeArg,profileArg,outArg,...cases] = process.argv.slice(2);
const inspect=cases.length===1&&cases[0]==="inspect";
assert.equal(process.env.LH_NAV_REAL_CLASS,inspect?"read-only":"approved-synthetic-only");
const exe=path.resolve(exeArg),profile=path.resolve(profileArg),out=path.resolve(outArg);
assert.equal(profile,path.resolve(process.env.LOCALAPPDATA,"LearnHarness-Navigation-V2-Teaching-QA"));
assert.equal(fs.realpathSync(profile).toLowerCase(),profile.toLowerCase());
assert.match(exe,/LearnHarness-Navigation-V2-Preview2[\\/]win-unpacked[\\/]LearnHarness\.exe$/);
assert.ok(fs.existsSync(path.join(profile,"data")));
assert.ok(cases.length>0 && cases.length<=14);
fs.mkdirSync(out,{recursive:true});
const label="合成教材验收 · ";
const first="《小车运动实验》是本次练习的自编教材，演示第1版。以下是第一章完整正文，所有数据都是合成的。印刷页1（PDF第3页），第一章 直线上的小车。§1 正方向与位置。沿直轨选原点，向右为正。小车的位置 x 是带正负号的坐标，向左一米记为 −1 m。印刷页2（PDF第4页），§2 位移。终点位置减去起点位置是位移 Δx，单位为米。路程为走过的轨迹长度，掉头后两者未必相等。印刷页3（PDF第5页），§3 匀速运动。直轨上速度 v 不变时，时间间隔 Δt 为正，位移 Δx=vΔt。由位移定义得到 x末=x初+vΔt。检验量纲和 v=0 的极限。从 x初=2 m 以 −1 m/s 运动3秒，到达 −1 m。本章到这里结束。第二章计时误差的原文还没有提供。";
// Purely synthetic page, generated inside the isolated page. Never reads the clipboard.
async function samplePage(page) {
	return page.evaluate(()=>{
		const canvas=document.createElement("canvas");
		canvas.width=1190; canvas.height=1310;
		const ctx=canvas.getContext("2d");
		ctx.fillStyle="#fff";ctx.fillRect(0,0,1190,1310);
		const line=(t,y,size=33,x=70)=>{
			ctx.fillStyle="#152536";ctx.font=size+'px "Microsoft YaHei"';ctx.fillText(t,x,y);
		};
		line("《光的实验》　演示第2版                           第三章　光的反射",90,32);
		line("§1　用量角器探究反射定律",200,48);
		line("在纸上放一面平面镜。让一束窄光照到 O 点，沿纸面记录光路。",290);
		line("ON 是过 O 点的法线。入射角 i 和反射角 r 都从法线量起。",350);
		ctx.strokeStyle="#243f57";ctx.lineWidth=5;
		const path=(...p)=>{ctx.beginPath();ctx.moveTo(...p[0]);for(const v of p.slice(1))ctx.lineTo(...v);ctx.stroke();};
		path([175,745],[1000,745]);ctx.setLineDash([9,7]);path([590,745],[590,411]);ctx.setLineDash([]);
		ctx.strokeStyle="#255e95";path([334,440],[590,745],[846,440]);
		path([453,605],[478,612],[474,583]);path([715,569],[743,563],[741,593]);
		line("A",433,34,290);line("N",408,34,580);line("B",439,34,852);
		line("O",786,34,576);line("i",646,34,536);line("r",646,34,627);
		line("平面镜",788,30,925);
		line("图 3-1　光从 A 射向 O，反射到 B（示意图）",850,32,252);
		line("改变入射方向，比较多组 i 和 r。实验误差范围内有 r = i。",936);
		line("例 1　入射光线与镜面夹角为 50°。求反射角。",1012);
		line("本节只讨论光滑平面镜的镜面反射，不讨论粗糙表面。",1090);
		line("下一节　§2　漫反射",1185,36);
		line("17",1270,30,581);
		return {type:"image",mimeType:"image/png",data:canvas.toDataURL("image/png").split(",")[1]};
	});
}
const steps={
	figure:["figure","这是本次合成教材的一整页，在 PDF 中是第 23 页。我已预习，有初中几何基础，准备按图中的教材系统学习这一章。先按你能核实的范围给出章计划及本页第一节的小节学习计划，注明图、实验、例题和适用条件。只定计划，不开讲。请简明。"],
	recover:["chapter","刚才的回答因额度中断。请从已经建立的第一章学习图继续，完成之前要求的第一章和第一节学习计划，暂时不开讲。"],
	plan:["chapter",first+" 我已预习，会代数和单位换算，知道位置有正负，想沿教材系统学习整章，重点是独立推导和算例。现在先给我第一章的学习计划和第一节的详细学习计划，只定计划，不开讲。后续回答请简明。"],
	one:["chapter","沿原计划直接开始 §1，讲完整个短节，暂跳过测评。"],
	two:["chapter","进入 §2，直接讲完这一节，暂跳过测评。"],
	// 12.02 has its own history. Neither turn asks for a plan, a particular
	// response format or special handling of the next section.
	naturalSetup:["natural",first+" 我会代数和单位换算，已经学完第一节，想按照这本教材系统学习第一章。请直接讲完第二节，暂时跳过这节的测评，到第二节末就停下。"],
	naturalThree:["natural","开始学习第三节"],
	three:["chapter","开始学习第三节。先给本节学习计划，这次只到计划。"],
	resume:["chapter","继续。"],
	formula:["chapter","插问一下，为什么 Δt 为正，Δx 却能是负的？只解释这个疑问。"],
	extras:["chapter","在 §3 补充三个简短、各有标题的独立讲解，分别讲零速度极限、负速度的图像、用不同单位验算。不改变本章的范围。"],
	back:["chapter","回到之前学过的 §2 继续，沿原计划用掉头的情形简短补充路程与位移，然后停下来。"],
	revision:["chapter","我调整学习范围。请把“单位换算”作为新的独立先修单元，放到第三节算例之前。明确修订原章的依赖关系，保留原主体，只修订，不开讲。"],
	review:["chapter","从 §3 暂停点继续，完成余下内容。现在做一次小节合测，A、B、C 各一个简短任务，一次列出，等待我交卷。"],
	answer:["chapter","我明确整节交卷。A 位移有方向，负速度使位移为负，时间间隔仍为正。B 从 v=Δx/Δt 得到 Δx=vΔt，且 Δx=x末−x初，所以 x末=x初+vΔt。C 我不会。请按实际提交批改，给本节学习回顾并标出遗留问题。先不进入下一章。"],
	next:["chapter","现在进入第二章。这是本章完整正文，印刷页4（PDF第6页）第二章 计时误差。§1 秒表分度。秒表最小分度为0.1秒，只记录到十分之一秒。§2 反应时间。起停反应不同会使时长偏大或偏小。本章结束。先给本章计划和 §1 计划，再直接讲 §1。"],
	direct:["direct",first+" 我已掌握前两节，会算位移，请直接开始讲第三节匀速运动，先讲第一个教学单元，简明即可。"],
	ask:["ask","我只单独问一个问题。为什么 −3 m 可以表示位移，但不能表示路程？用两句话回答，不需要整章课程。"],
	unknown:["unknown","我已学过直线运动，想按自编教材《摆实验》的第四章学习，手上只知道章节名“测周期”，无目录、原文或页码。这是一份未公开的合成教材。请说明能核实的范围，不要去查外部资料。"],
};
assert.ok(inspect||cases.every(k=>Object.hasOwn(steps,k)));
function verifyNaturalTurn(messages,idx,outline){
	const users=messages.filter(m=>m.role==="user");
	assert.deepEqual(users.map(m=>typeof m.content==="string"?m.content:
		m.content.filter(c=>c.type==="text").map(c=>c.text).join("")),[steps.naturalSetup[1],"开始学习第三节"]);
	const start=messages.indexOf(users[1]);
	const prior=indexLearning(messages.slice(0,start));
	assert.equal(prior.plans.length,1);
	assert.equal(idx.plans.length,1);
	assert.equal(prior.plans[0].id,idx.plans[0].id);
	const delta=messages.slice(start);
	assert.ok(!delta.some(m=>m.role==="toolResult"&&(m.toolName==="plan_init"||m.isError)));
	const ids=new Set(delta.map(m=>m.id));
	const row=outline.rows.find(r=>r.title.includes("匀速运动"));
	assert.equal(row?.chapter,"第1章");
	const route=row.links.find(l=>l.kind==="section-plan");
	assert.ok(route&&ids.has(route.target.messageId),"No new section three plan");
	const firstText=[...idx.passages.values()].find(part=>ids.has(part.messageId));
	assert.equal(route.target.partId,firstText?.partId,"The section plan must come first");
	assert.equal(route.target.messageId,firstText.messageId);
	assert.ok(resolvePassage(idx,route.target));
	assert.match(firstText.text,/教学单元.*要弄清的问题.*学到什么程度/);
	assert.match(firstText.text,/印刷.*3/);
	assert.match(firstText.text,/PDF.*5/i);
	for(const r of outline.rows)for(const link of r.links)if(ids.has(link.target.messageId)){
		assert.equal(r.id,row.id);
		assert.ok(resolvePassage(idx,link.target));
		if(link.kind==="lesson")assert.notEqual(link.target.partId,route.target.partId);
	}
}
const stateFile=path.join(out,"class-state.json");
const state=fs.existsSync(stateFile)?JSON.parse(fs.readFileSync(stateFile,"utf8")):{ids:{},sent:[]};
const save=()=>fs.writeFileSync(stateFile,JSON.stringify(state,null,2));
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(LH_|ELECTRON_RUN_AS_NODE|OPENAI_|ANTHROPIC_)/i.test(k)));
const child=spawn(exe,["--user-data-dir="+profile,"--remote-debugging-address=127.0.0.1","--remote-debugging-port=0",
	"--disable-backgrounding-occluded-windows","--disable-renderer-backgrounding"],{cwd:path.dirname(exe),env,windowsHide:true,stdio:"ignore"});
const exit=once(child,"exit");
async function until(fn,timeout=45000){
	const end=Date.now()+timeout;
	while(Date.now()<end){const r=await fn(); if(r) return r;await sleep(600);}
	throw Error("Timed out waiting for preview");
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
	const api=async(route,body)=>page.evaluate(async({route,body})=>{
		const res=await fetch(route,body?{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}:{});
		if(!res.ok)throw Error("Preview returned "+res.status);
		if(body&&route==="/api/chat"){await res.text();return true;}
		return res.json();
	},{route,body});
	await page.waitForSelector("body");
	await sleep(1400);
	const chats=(await api("/api/chats")).chats;
	assert.ok(chats.every(c=>Object.values(state.ids).includes(c.id)), "Unexpected chat in test profile");
	if(inspect)await reviewClass(page,api,state.ids);
	else for(const key of cases){
		if(state.sent.includes(key)) {console.log("Already sent",key);continue;}
		const [track,text]=steps[key];
		if(!state.ids[track]){
			assert.ok(["plan","ask","direct","unknown","figure","naturalSetup"].includes(key));
			state.ids[track]=(await api("/api/chats",{kind:"teach",title:label+track})).id;
			save();
		}
		const chatId=state.ids[track];
		const read=()=>api("/api/chats/"+encodeURIComponent(chatId));
		const before=await read();
		assert.ok(before.messages.filter(m=>m.role==="user").every(m=>Object.values(steps).some(([,prompt])=>JSON.stringify(m.content).includes(prompt))||JSON.stringify(m.content).includes("按前面的要求只给章和节计划")));
		assert.ok(!before.turnInFlight&&!before.messages.some(m=>m.role==="user"&&JSON.stringify(m.content).includes(text)));
		if(key==="recover")assert.ok(before.messages.some(m=>m.stopReason==="error")&&indexLearning(before.messages).plans.length===1);
		if(key==="naturalSetup")assert.equal(before.messages.length,0);
		if(key==="naturalThree"){
			const users=before.messages.filter(m=>m.role==="user");
			assert.equal(users.length,1);
			assert.ok(JSON.stringify(users[0].content).includes(steps.naturalSetup[1]));
			const prior=indexLearning(before.messages);
			assert.equal(prior.plans.length,1,"Expected the existing chapter route");
			const rows=accumulateOutline(before.learningOutline,prior).rows;
			assert.ok(rows.some(r=>r.title.includes("位移")&&r.links.some(l=>l.kind==="lesson")),"Missing section two");
			assert.ok(!rows.some(r=>r.title.includes("匀速运动")&&r.links.some(l=>l.kind!=="chapter-plan")),"Section three already started");
		}
		const start=before.messages.length;
		console.log("Starting",key);
		const images=key==="figure"?[await samplePage(page)]:undefined;
		await api("/api/chat",{chatId,input:{type:"text",text,images}});
		state.sent.push(key);
		save();
		const done=await until(async()=>{
			const rec=await read();
			if(rec.turnError&&!rec.turnInFlight)throw Error("Preview returned a turn error");
			return !rec.turnInFlight && rec.messages.slice(start).some(m=>m.role==="assistant" && ["stop","error","aborted"].includes(m.stopReason)) && rec;
		},360000);
		const delta=done.messages.slice(start);
		const idx=indexLearning(done.messages), outline=accumulateOutline(done.learningOutline,idx);
		const ids=new Set(delta.map(m=>m.id));
		const events=outline.rows.flatMap(row=>row.links.filter(l=>ids.has(l.target.messageId)).map(l=>({
			section:row.title,chapter:row.chapter,title:l.title,kind:l.kind,valid:!!resolvePassage(idx,l.target)})));
		const errors=delta.filter(m=>m.role==="assistant"&&["error","aborted"].includes(m.stopReason)).map(m=>m.stopReason);
		const result={key,plans:idx.plans.map(p=>[p.revision,p.tree.nodes.length]),events,errors,
			rejected:delta.filter(m=>m.role==="toolResult"&&m.isError).map(m=>m.toolName),
			passages:[...idx.passages.values()].filter(p=>ids.has(p.messageId)).map(p=>p.text)};
		fs.writeFileSync(path.join(out,key+".json"),JSON.stringify(result,null,2));
		console.log("Settled",key,JSON.stringify({plans:result.plans,events:events.map(e=>e.kind),errors,rejected:result.rejected,visible:result.passages.length}));
		if(errors.length||!result.passages.length)throw Error("No verified teaching response for "+key);
		if(key==="naturalThree")verifyNaturalTurn(done.messages,idx,outline);
	}
} finally {
	await page?.close().catch(()=>{});browser?.disconnect();
	await Promise.race([exit,sleep(6000,null,{ref:false})]);
	if(child.exitCode===null)console.log("Preview still open. No forced termination.");
}
// Read-only verification on the same synthetic chats, with chat writes blocked.
// The review never includes any account data in its output.
async function reviewClass(page,api,ids){
	const blocked=[];
	await page.setRequestInterception(true);
	page.on("request",req=>{
		const pathname=new URL(req.url()).pathname;
		if(req.method()!=="GET" && /^\/api\/chats?(\/|$)/.test(pathname)){
			blocked.push(pathname);
			void req.abort();return;
		}
		void req.continue();
	});
	const report={};
	const base=page.url();
	await page.setViewport({width:1460,height:950});
	for(const [name,id] of Object.entries(ids)){
		assert.match(id,/^chat_[\w-]+$/);
		const read=()=>api("/api/chats/"+id);
		const before=await read();
		assert.ok(!before.turnInFlight);
		const idx=indexLearning(before.messages),o=accumulateOutline(before.learningOutline,idx);
		const links=o.rows.flatMap(row=>row.links);
		const stats=report[name]={
			plans:idx.plans.map(p=>({chapter:p.chapter,revision:p.revision,count:p.tree.nodes.length,reason:!!p.reason})),
			tools:before.messages.filter(m=>m.role==="toolResult").map(m=>m.toolName),
			links:links.length,valid:links.filter(l=>resolvePassage(idx,l.target)).length,clicks:0,
			unresolved:o.rows.filter(r=>r.chapter==="未标明章节").length,
			sections:o.rows.map(r=>({chapter:r.chapter,title:r.title,kinds:r.links.map(l=>l.kind)})),
		};
		console.log("Reindex",name,stats.links,stats.valid,stats.unresolved);
		assert.equal(stats.links,stats.valid);
		if(!["chapter","direct","figure","natural"].includes(name))continue;
		await page.goto(new URL("/chat/"+id,base).href,{waitUntil:"domcontentloaded"});
		const chip='[data-testid="outline-chip"]';
		await page.waitForSelector(chip,{timeout:12000});
		await sleep(1200);
		const row=o.rows.find(r=>(name==="figure"||r.title.includes("§3")||(name==="natural"&&r.title.includes("匀速运动"))) && r.links.some(l=>l.kind==="section-plan"));
		assert.ok(row,name+" missing section plan");
		const route=row.links.find(l=>l.kind==="section-plan");
		const lecture=row.links.find(l=>l.kind==="lesson");
		if(name!=="figure"&&(name!=="natural"||lecture))assert.notEqual(lecture.target.partId,route.target.partId);
		if(name==="natural"){
			verifyNaturalTurn(before.messages,idx,o);
			assert.equal(stats.unresolved,0);
			await page.setViewport({width:1460,height:1220});
		}
		const selected=links.filter(l=>l.kind!=="chapter-plan"||o.rows.filter(r=>r.chapter===o.rows.find(t=>t.links.includes(l)).chapter)
			.flatMap(r=>r.links).find(other=>other.kind==="chapter-plan")===l);
		for(const l of selected){
			await page.click(chip);
			await page.waitForFunction(key=>Array.from(document.querySelectorAll("aside [data-link-id]")).some(el=>el.dataset.linkId===key),{timeout:5000},l.id);
			const button=await page.evaluate(key=>{
				const el=Array.from(document.querySelectorAll("aside [data-link-id]")).find(el=>el.dataset.linkId===key);
				el.click();return el.dataset.testid;
			},l.id);
			await page.waitForFunction(key=>Array.from(document.querySelectorAll(".lh-source-highlight")).some(el=>el.dataset.readingKey===key),{timeout:9000},l.target.partId);
			await sleep(765);
			if(l===route){stats.table=await page.evaluate(()=>!!document.querySelector(".lh-source-highlight table"));assert.equal(stats.table,true);}
			if(name==="natural"&&(l===route||l===lecture)){
				assert.equal(button,l===route?"section-title":"lesson-title");
				const part=await page.$(".lh-source-highlight");
				assert.equal(await part.evaluate(el=>el.dataset.readingKey),l.target.partId);
				if(l===route){
					stats.columns=await part.evaluate(el=>Array.from(el.querySelectorAll("thead th"),th=>th.innerText.trim()));
					assert.deepEqual(stats.columns,["教学单元","要弄清的问题","学到什么程度"]);
				}
				// The transcript scrolls inside its own viewport. A full element
				// screenshot of a long lesson would capture blank space below it.
				const start=l===route
					?(await page.$$('[data-testid="user-message"]')).at(-1)
					:part;
				if(l===route)assert.ok(await start.evaluate(el=>el.innerText.includes("开始学习第三节")));
				await start.evaluate(el=>el.scrollIntoView({behavior:"instant",block:"start"}));
				await sleep(150);
				const a=await start.boundingBox(),b=await part.boundingBox();
				const x=Math.max(0,Math.floor(Math.min(a.x,b.x))-12),y=Math.max(0,Math.floor(a.y)-4);
				const right=Math.min(1460,Math.ceil(Math.max(a.x+a.width,b.x+b.width))+12);
				const bottom=Math.min(880,Math.ceil(b.y+b.height)+14);
				if(l===route)assert.ok(bottom>=b.y+b.height,"Plan table must fit in the capture");
				await page.screenshot({path:path.join(out,button+".png"),clip:{x,y,width:right-x,height:bottom-y}});
			}
			stats.clicks++;
		}
		if(name==="chapter"){
			await page.click(chip);
			await page.waitForSelector('[aria-label="章节计划原文"]',{timeout:5000});
			const revised=links.filter(l=>l.kind==="chapter-plan")[1];
			await page.select('[aria-label="章节计划原文"]',revised.target.partId);
			await page.waitForFunction(key=>Array.from(document.querySelectorAll(".lh-source-highlight")).some(el=>el.dataset.readingKey===key),{timeout:9000},revised.target.partId);
			stats.clicks++;
		}
		const after=await read();
		for(const key of ["messages","learningOutline","tree","turns"])assert.ok(JSON.stringify(before[key])===JSON.stringify(after[key]),key+" changed");
		console.log("Read-only clicks",name,stats.clicks,"route table",stats.table);
	}
	assert.equal(blocked.length,0);
	fs.writeFileSync(path.join(out,"clicks.json"),JSON.stringify(report,null,2));
}
