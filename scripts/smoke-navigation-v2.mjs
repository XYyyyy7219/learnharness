/** Offline desktop rehearsal. The demo profile contains only a synthetic V1 directory. */
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { connect } from "puppeteer-core";
import { exerciseDirectory, makeExercise } from "./navigation-interactions.mjs";
const actions=process.argv.includes("--actions");

const exe = path.resolve(process.argv[2]), out = path.resolve(process.argv[3]);
fs.mkdirSync(out, {recursive:true});
const profile = fs.mkdtempSync(path.join(out,"profile-"));
process.env.LH_DATA_DIR = path.join(profile,"data");
const { chatStore } = await import("../src/store/chats.ts");
const chat = chatStore.createChat("原子物理 · 卢瑟福散射");
const file = path.join(profile,"data","chats",chat.id+".json");
const messages=[];
function say(id,body) {
	const content = typeof body==="string" ? [{type:"text",text:body}] : [body];
	messages.push({id,role:"assistant",content,model:"test",provider:"fixture",api:"openai-completions",timestamp:Date.now(),
		stopReason:typeof body==="string"?"stop":"toolUse",usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,
			cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}});
}
function user(content) {messages.push({id:"u"+messages.length,role:"user",timestamp:Date.now(),content});}
function tool(name,args,details) {
	const id="tool"+messages.length;
	say(id,{id,type:"toolCall",name,arguments:args});
	messages.push({role:"toolResult",id:id+"-ok",toolCallId:id,toolName:name,content:[{type:"text",text:"ok"}],
		details:{ok:true,...details},timestamp:Date.now(),isError:false});
}
const nodes={};
function plan(add,change) {
	Object.assign(nodes,add);
	const tree={nodes:Object.entries(nodes).map(([id,title])=>({id,title})),version:1,edges:[]};
	const meta={change,chapter:"第1章"};
	tool("plan_init",{mermaid:"graph TD",...meta},{tree,...meta});
	chatStore.saveTree(chat.id,tree);
}
function lesson(nodeId,id,body,meta={}) {
	tool("lesson_position",{nodeId,...meta},{nodeId,...meta});
	say(id,body);
}
user("我已预习，请先给我本章的学习路线。");
tool("probe_done",{},{});
if (actions) {
	makeExercise({lesson,plan,tool,user});
} else {
plan({model:"第1章 §2 卢瑟福模型的提出",scatter:"第1章 §3 卢瑟福散射公式",verify:"第1章 §4 实验验证"},"new");
lesson("model","chapter","# 第1章 · 章节学习计划\n\n从原子核模型出发，推导微分散射截面，再讨论实验验证。",{kind:"chapter-plan",chapter:"第1章",title:"章节学习计划"});
user("进入第二节。");
lesson("model","prev","# 第1章 §2 卢瑟福模型的提出\n\n少数大角度偏转揭示了原子内部正电荷分布的重要信息。");
user("先看第三节的计划。");
plan({geometry:"§3 单粒子建模与入射几何",angle:"§3 速度积分与散射角",solid:"§3 入射环与立体角",counts:"§3 计数与微分截面"},"revise");
lesson("scatter","overview","# 第1章 §3「卢瑟福散射公式」｜学习计划\n\n**本节核心问题**　怎样从单粒子的轨迹预测探测器的计数？\n\n| 教学单元 | 要弄清的问题 | 学到什么程度 |\n|---|---|---|\n| 入射几何 | 怎样描述入射条件？ | 区分碰撞参数与最近距离 |\n| 散射角 | 粒子偏转多少？ | 推导偏转关系，检查极限 |\n| 微分截面 | 哪些粒子落在指定方向？ | 建立入射环与立体角的对应 |\n| 探测计数 | 实验实际测到什么？ | 根据束流与靶厚计算计数比 |\n\n**教学节奏**　先完成单粒子建模，再过渡到粒子束。");
for(const [id,desc] of Object.entries({geometry:"碰撞参数是入射渐近线到散射中心的垂直距离。",angle:"正碰时粒子沿入射方向原路返回。",solid:"同一碰撞参数对应入射平面上的一个圆环。",counts:"微分截面描述散射到单位立体角内的有效面积。"})){
	user("继续");
	lesson(id,id,"## "+nodes[id]+"\n\n"+desc);
}
user("补充三个例子。");
plan({ratio:"§3 补充一：多参数计数比",interval:"§3 补充二：角区间截面",thin:"§3 补充三：薄靶与重叠估算"},"revise");
for (const [id,desc] of Object.entries({ratio:"列出确实保持不变的实验量，再取比值。",interval:"角度区间内的截面需要对立体角积分。",thin:"先估算单个入射粒子发生指定散射的概率。"})) {
	lesson(id,id,"## "+nodes[id]+"\n\n"+desc);
	user("继续。");
}
for(let j=0;j<16;j++){say("more"+j,"补充讨论 · "+(j+1)+"\n\n这里的条件是薄靶近似。");user("继续。");}
}
chatStore.saveMessages(chat.id,messages);
const read=()=>JSON.parse(fs.readFileSync(file,"utf8"));
const original=read();
if(!actions) {
const rows=original.learningOutline.rows;
const section=rows.find(r=>r.links.some(l=>l.nodeId==="scatter"));
const additions=section.links.splice(-3).map(l=>({id:l.id,title:nodes[l.nodeId],chapter:"未标明章节",links:[l]}));
const legacy={version:1,revision:9,rows:[...rows,...additions].map(({id,title,chapter,links})=>({id,title,chapter,
	links:links.map(({id,planId,nodeId,target})=>({id,planId,nodeId,target}))}))};
fs.writeFileSync(file,JSON.stringify({...original,learningOutline:legacy},null,"\t"));
}
const before=fs.readFileSync(file);
const demo=path.join(out,"demo-profile","data","chats");
fs.mkdirSync(demo,{recursive:true});
fs.copyFileSync(file,path.join(demo,chat.id+".json"));
const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(LH_|ELECTRON_RUN_AS_NODE|OPENAI_|ANTHROPIC_|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)/i.test(k)));
env.LH_UPDATE_FEED="http://127.0.0.1:1/";
async function until(fn) {
	for(let i=0;i<120;i++){try{const v=await fn();if(v)return v;}catch{}await delay(250);}
	throw Error("Timeout: "+fn);
}
for(let round=0;round<2;round++) {
	const child=spawn(exe,["--user-data-dir="+profile,"--remote-debugging-port=0","--disable-backgrounding-occluded-windows",
		"--disable-renderer-backgrounding","--disable-features=CalculateNativeWinOcclusion"],{cwd:path.dirname(exe),env,windowsHide:true,stdio:"ignore"});
	const exit=once(child,"exit");
	let browser,page;
	try {
		const endpoint=await until(async()=>{const port=fs.readFileSync(path.join(profile,"DevToolsActivePort"),"utf8").split(/\r?\n/)[0];
			return (await fetch("http://127.0.0.1:"+port+"/json/version").then(r=>r.json())).webSocketDebuggerUrl;});
		browser=await connect({browserWSEndpoint:endpoint,defaultViewport:null});
		page=await until(async()=>(await browser.pages()).find(p=>p.url().startsWith("http://127.0.0.1:")));
		const writes=[],errors=[];
		page.on("pageerror",e=>errors.push(String(e)));
		page.on("request",r=>{const url=new URL(r.url());if(r.method()!=="GET"&&/\/api\/chat|completions/.test(url.pathname))writes.push(url.pathname);});
		await page.bringToFront();
		await page.setViewport({width:1440,height:900});
		await page.goto(new URL("/chat/"+chat.id,page.url()).href,{waitUntil:"domcontentloaded"});
		const click=async selector=>{await page.waitForSelector(selector,{visible:true,timeout:10000});await page.click(selector);};
		const act=async(label,selector="aside button")=>{
			await page.waitForFunction((s,t)=>Array.from(document.querySelectorAll(s)).some(b=>b.textContent.trim()===t&&!b.disabled),{timeout:8000},selector,label);
			await page.evaluate((s,t)=>Array.from(document.querySelectorAll(s)).find(b=>b.textContent.trim()===t&&!b.disabled).click(),selector,label);
		};
		const land=async id=>{await page.waitForSelector('[data-reading-key="'+id+'-t0"].lh-source-highlight',{timeout:9000});await delay(750);};
		const shot=async name=>{await delay(300);await page.screenshot({path:path.join(out,name+".png")});};
		const dir='[data-testid="outline-chip"]',head='[data-testid="section-title"]',unit='[data-testid="lesson-title"]';
		await page.waitForSelector(dir);await delay(1200);
		await click(dir);await page.waitForSelector(head);
		assert.doesNotMatch(await page.$eval('aside[aria-label="学习目录"]',e=>e.textContent),/未标明章节/);
		for (const label of await page.$$eval(unit,els=>els.map(e=>e.textContent.trim()))) assert.doesNotMatch(label,/^讲解 [1-9]/);
		if(actions){
			await exerciseDirectory({page,round,click,act,land,shot,dir,head,unit,read,before,file,writes,until});
		}else if(!round){
			await act("第1章");await land("chapter");await click(dir);
			await act("§3 卢瑟福散射公式",head);await land("overview");await shot("02-plan");
			await click(dir);await shot("01-restored");await act("速度积分与散射角",unit);await land("angle");
			await click(dir);await click('[aria-label="整理速度积分与散射角"]');await act("在计划中显示");
			await click('[data-testid="plan-popup"] summary');await shot("03-revisions");
			await click('[data-testid="plan-popup"] summary');
			await act("在目录中显示","button");await click('[data-testid="plan-node-angle"]');
			await page.waitForSelector(head);
			assert.deepEqual(writes,[]);assert(fs.readFileSync(file).equals(before));
			await act("保存整理结果");await until(()=>read().learningOutline.revision===10);
			await click('[aria-label="整理速度积分与散射角"]');await act("上移");
			const order=()=>read().learningOutline.rows.find(r=>r.links.some(l=>l.nodeId==="angle")).links.map(l=>l.nodeId).join(",");
			await until(()=>order().startsWith("scatter,angle,geometry"));
			await act("撤销");await until(()=>order().startsWith("scatter,geometry,angle"));
			await click('[aria-label="整理速度积分与散射角"]');await act("上移");await until(()=>order().startsWith("scatter,angle,geometry"));
			await click('[aria-label="整理速度积分与散射角"]');await click('[aria-label="讲解标题"]');
			await page.keyboard.down("Control");await page.keyboard.press("a");await page.keyboard.up("Control");
			await page.keyboard.sendCharacter("速度积分 · 我的推导");await act("保存标题和类型");
			await until(()=>read().learningOutline.revision===14);await shot("04-edited");
			assert.equal(writes.length,5);assert(writes.every(w=>w.endsWith("/outline")));
			console.log("Verified V1 repair, both plan headers, individual lecture, graph round trip, persist, reorder, undo and rename");
		}else{
			const labels=await page.$$eval(unit,els=>els.map(e=>e.textContent.trim()));
			assert(labels.indexOf("速度积分 · 我的推导")>=0 && labels.indexOf("速度积分 · 我的推导")<labels.indexOf("单粒子建模与入射几何"));
			await act("速度积分 · 我的推导",unit);await land("angle");
			await click('[aria-label="返回当前学习位置"]');await land("thin");
			await click(dir);await act("§3 卢瑟福散射公式",head);await land("overview");
			assert.deepEqual(writes,[]);console.log("Verified restart, current learning location, plan target and original teaching history");
		}
		assert.deepEqual({...read(),learningOutline:null},{...original,learningOutline:null});
		assert.deepEqual(errors,[]);
	} catch(error) {
		await page?.screenshot({path:path.join(out,"failure.png")}).catch(()=>{});
		throw error;
	} finally {
		await page?.close().catch(()=>{});browser?.disconnect();
		await Promise.race([exit,delay(5000,null,{ref:false})]);if(child.exitCode===null)child.kill();
	}
}
