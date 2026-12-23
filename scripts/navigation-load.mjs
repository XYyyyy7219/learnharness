/** Local synthetic workload for smoke-personal-prompts.mjs. Run only with
 * LH_NAV_LOAD=1 LH_EXPECT_NAV_V2=1 node --import tsx and a fresh demo profile. */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

const sections=24, lectures=10;

// Deterministic vector paths and text. No book or personal sources.
function workbook() {
	const objs=["","<< /Type /Catalog /Pages 2 0 R >>","","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
	const kids=[];
	for (let p=1;p<=72;p++){
		const n=objs.length;
		kids.push(n+" 0 R");
		const strokes=[];
		for (let j=0;j<1200;j++) {
			const y=30+j%700;
			strokes.push("42 "+y+" m 150 "+((y+p)%710)+" 350 "+((y*j)%720)+" 540 "+(y+6)+" c S");
		}
		const content="BT /F1 20 Tf 42 780 Td (Synthetic optics / "+p+") Tj ET\n0.15 0.3 0.6 RG 0.14 w\n"+strokes.join("\n")+"\n";
		objs.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 840] /Resources << /Font << /F1 3 0 R >> >> /Contents "+(n+1)+" 0 R >>",
			"<< /Length "+content.length+" >>\nstream\n"+content+"endstream");
	}
	objs[2]="<< /Type /Pages /Count "+kids.length+" /Kids ["+kids.join(" ")+"] >>";
	let pdf="%PDF-1.4\n";
	const xref=["0000000000 65535 f "];
	for (let n=1;n<objs.length;n++){
		xref.push(String(pdf.length).padStart(10,"0")+" 00000 n ");
		pdf+=n+" 0 obj\n"+objs[n]+"\nendobj\n";
	}
	return pdf+"xref\n0 "+objs.length+"\n"+xref.join("\n")+"\ntrailer\n<< /Root 1 0 R /Size "+objs.length+" >>\nstartxref\n"+pdf.length+"\n%%EOF\n";
}

export async function seedLoad(data) {
	process.env.LH_DATA_DIR=data;
	const {chatStore}=await import("../src/store/chats.ts");
	const chat=chatStore.createChat("合成光学 · 并行操作");
	const messages=[];
	const push=body=>messages.push({id:"event-"+messages.length,timestamp:Date.now(),...body});
	const say=content=>push({role:"assistant",api:"openai-completions",model:"test",provider:"fixture",stopReason:content.type==="text"?"stop":"toolUse",content:[content],
		usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}});
	function tool(name,args,detail) {
		const id="call"+messages.length;
		say({type:"toolCall",id,name,arguments:args});
		push({role:"toolResult",toolName:name,toolCallId:id,isError:false,details:{ok:true,...detail},content:[{type:"text",text:"ok"}]});
	}
	const chapter="第1章";
	const nodes=Array.from({length:sections},(_,i)=>({id:"n"+i,title:chapter+" §"+(i+1)+" 实验 "+(i+1)}));
	const tree={version:1,nodes,edges:nodes.slice(1).map((node,i)=>({from:nodes[i].id,to:node.id}))};
	push({role:"user",content:"我已预习，直接开始。"});
	tool("probe_done",{},{});
	tool("plan_init",{mermaid:"graph TD"},{tree,chapter,change:"new"});
	for(const node of nodes) for(let j=1;j<=lectures;j++){
		const meta={chapter,section:node.title.slice(chapter.length+1),kind:"lesson",title:"光路分析 "+j,nodeId:node.id};
		tool("lesson_position",meta,meta);
		say({type:"text",text:"## "+node.title+" · "+meta.title+"\n\n验证公式 $x^2+y^2=r^2$ 的适用条件。"});
	}
	chatStore.saveTree(chat.id,tree);
	chatStore.saveMessages(chat.id,messages);
	const pdf=path.join(data,"optics.pdf");
	fs.writeFileSync(pdf,workbook(),"ascii");
	return {chat:chat.id,pdf};
}

export async function checkLoad(page,base,fixture,started,finish,requests) {
	const {chat,pdf}=fixture;
	await page.bringToFront();
	await page.setViewport({width:1600,height:990});
	await page.goto(new URL("/chat/"+chat,base).href,{waitUntil:"domcontentloaded"});
	const panel="[data-session-plugin-panel] .pdf-reader";
	await page.waitForSelector('button[aria-label="PDF 阅读器"]');
	await page.click('button[aria-label="PDF 阅读器"]');
	await (await page.waitForSelector(panel+' input[type=file]')).uploadFile(pdf);
	await page.waitForSelector(panel+' [data-page-number="1"] canvas');
	const editor='[data-attachment-composer] [data-file-path-input]';
	await page.click(editor);
	await page.keyboard.sendCharacter("请继续说明光路。");
	await page.click('[data-attachment-composer] button[aria-label="发送"]');
	await started();
	await page.waitForFunction(()=>document.querySelector("[data-session-find-root]")?.textContent.includes("并行验收中"));
	const elapsed=async task=>{
		const start=performance.now();await task();
		await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
		return Math.round(performance.now()-start);
	};
	const openMs=await elapsed(async()=>{
		await page.click('[data-testid="outline-chip"]');
		await page.waitForFunction(n=>document.querySelectorAll('[data-testid="lesson-title"]').length===n,{},sections*lectures);
	});
	const jumpMs=await elapsed(async()=>{
		await page.click('[data-testid="lesson-title"]');
		await page.waitForSelector(".lh-source-highlight");
	});
	const pdfMs=await elapsed(async()=>{
		await page.evaluate(()=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="收起工具栏").click());
		await page.waitForFunction(()=>Array.from(document.querySelectorAll("button")).some(b=>b.textContent.trim()==="展开工具栏"));
	});
	assert.equal(requests(),1);
	await finish();
	await page.waitForFunction(async id=>{
		const saved=await (await fetch("/api/chats/"+id)).json();
		return !saved.turnInFlight && JSON.stringify(saved.messages.at(-1)).includes("并行验收结束");
	},{timeout:12000},chat);
	assert.equal(requests(),1);
	console.log("Combined workload",JSON.stringify({sections,lectures:sections*lectures,pages:72,openMs,jumpMs,pdfMs,requests:requests()}));
}
