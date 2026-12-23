/** Additional test mode of smoke-navigation-v2.mjs --actions. No credentials or model. */
import fs from "node:fs";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

export function makeExercise({lesson,plan,tool,user}) {
	const tree={version:1,nodes:[{id:"s",title:"第2章 §1 光谱"}],edges:[]};
	tool("plan_init",{}, {tree,chapter:"第2章",change:"new",book:"模拟教材",edition:"第二版"});
	lesson("s","old","## 光谱",{chapter:"第2章",section:"§1 光谱",kind:"lesson",title:"观测光谱"});
	user("回到第一章学习散射。");
	plan({prev:"第1章 §2 核式模型",s:"第1章 §3 散射",future:"第1章 §4 验证"},"new");
	lesson("prev","prior","## 核式模型");
	const section="§3 散射",chapter="第1章";
	function emit(id,kind,title) {
		lesson("s",id,"## "+title+"\n\n对应原文 "+id,{chapter,section,kind,title});
		user("继续。");
	}
	emit("route","section-plan","本节路线");
	emit("geo","lesson","碰撞参数");
	emit("again","lesson","碰撞参数");
	emit("update","section-plan","新路线");
	emit("extra","supplement","薄靶近似");
	emit("count","supplement","探测计数");
	emit("ratio","supplement","计数比");
	emit("assessment","assessment","基础题");
	emit("review","review","总结");
}

export async function exerciseDirectory({page,round,click,act,land,shot,dir,head,unit,read,before,file,writes,until}) {
	const menu='[aria-label="小节菜单§3 散射"]';
	const popup='[aria-label="选择讲解"]';
	const map='[data-testid="plan-chip"]';
	const titleEdit='[aria-label="就地重命名"]';
	const rows=()=>read().learningOutline.rows;
	const id=l=>l.target.messageId;
	const row=msg=>rows().find(r=>r.links.some(l=>id(l)===msg));
	const order=msg=>row(msg)?.links.map(id).join(",");
	const ready=async()=>{await page.waitForSelector(head);await delay(250);};
	const back=async()=>{await click(dir);await ready();};
	async function mouse(source,dest,lower=false){
		const center=async selector=>{
			const handle=await page.waitForSelector(selector,{visible:true,timeout:5000});
			const rect=await handle.boundingBox();
			assert.ok(rect&&rect.height>0,selector);
			return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
		};
		const a=await center(source),b=await center(dest);
		if (lower) b.y+=Math.min(10,(await (await page.$(dest)).boundingBox()).height*0.3);
		await page.mouse.move(a.x,a.y);
		await page.mouse.down();
		await page.mouse.move(a.x+12,a.y+1,{steps:4});
		await delay(80);
		await page.mouse.move(b.x-4,b.y,{steps:32});
		// Enter the target and move inside it to deliver dragover before release.
		await page.mouse.move(b.x,b.y,{steps:4});
		await delay(100);
		await page.mouse.up();
	}
	async function change(fn,check,label) {
		const v=read().learningOutline.revision;
		await fn();
		await page.waitForFunction(()=>!document.querySelector('aside fieldset:disabled'),{timeout:5000});
		for(let j=0;j<55;j++){
			if (read().learningOutline.revision===v+1 && check()){
				await delay(280); console.log(label,"OK"); return;
			}
			await delay(100);
		}
		throw Error(label+" failed "+JSON.stringify(rows().map(r=>[r.chapter,r.title,r.links.map(id)])));
	}
	async function undo(check){
		await change(async()=>{
			await page.focus('aside button[aria-label="定位当前目录项"]');
			await page.keyboard.down("Control");await page.keyboard.press("z");await page.keyboard.up("Control");
		},check,"Ctrl+Z");
	}
	await ready();
	if(round){
		await page.waitForSelector('[aria-label="展开§3 散射"]',{timeout:5000});
		await click('[aria-label="定位当前目录项"]');
		await page.waitForSelector('[aria-label="整理我改的计数比"]',{timeout:5000});
		await act("§3 散射",head);await land("update");
		assert.deepEqual(writes,[]);
		console.log("Restart verified default route, fold state, reveal current, inline rename and read-only navigation");
		return;
	}
	await page.setViewport({width:810,height:730});
	await delay(350);
	assert.ok(await page.$eval('aside[aria-label="学习目录"]',el=>el.scrollWidth<=el.clientWidth+1));
	await shot("20-narrow");
	await page.setViewport({width:1440,height:900});
	await delay(350);
	await act("显示未学");
	assert.match(await page.$eval('aside[aria-label="学习目录"]',e=>e.textContent),/§4 验证.*暂无讲解/);
	await act("隐藏未学");
	await act("全部折叠");
	assert.equal(await page.$(head),null);
	await act("全部展开");await ready();
	await act("§3 散射",head);await land("route");
	await click(map);await click('[data-testid="plan-node-s"]');
	await page.waitForSelector(popup,{timeout:5000});
	assert.equal(await page.$$eval(popup+" button",els=>els.length),6);
	await shot("21-multiple");
	await act("3 · 薄靶近似",popup+" button");await land("extra");
	await click(map);await act("在目录中显示","button");await click('[data-testid="plan-node-s"]');
	await act("2 · 碰撞参数",popup+" button");await ready();
	await page.waitForFunction(()=>document.activeElement?.textContent?.includes("再次讲解"),{timeout:5000});
	await click(menu);await shot("22-versions");
	await act("在计划中显示",'[aria-label="小节计划历史"] button');
	await page.waitForSelector('[data-testid="plan-node-s"]',{timeout:6000});
	await click('[data-testid="plan-popup-close"]');
	await back();await click(menu);
	await act("编辑小节",'[aria-label="小节计划历史"] button');
	assert.equal(await page.$eval('input[list="outline-chapters"]',e=>e.value),"第1章");
	await act("取消");await ready();await click(menu);
	console.log("Section actions open the original plan and section editor");
	assert.deepEqual(writes,[]);assert(fs.readFileSync(file).equals(before));
	await change(()=>act("设为默认"),()=>row("route").preferredPlan===row("route").links.find(l=>id(l)==="update").id,"Select default");
	await act("§3 散射",head);await land("update");await back();
	await act("编辑");
	await page.setViewport({width:1500,height:1510});
	await delay(360);
	const byTitle=title=>'[data-testid="lesson-title"][title="'+title+'"]';
	const handle=title=>'[aria-label="选择'+title+'"]';
	const grip=title=>'div:has(> '+handle(title)+') > span[draggable=true]';
	await page.click(byTitle("计数比"),{count:2});
	await page.waitForSelector(titleEdit,{timeout:4000});
	await page.keyboard.press("Escape");assert.equal(await page.$(titleEdit),null);
	await change(async()=>{
		await page.click(byTitle("计数比"),{count:2});await page.waitForSelector(titleEdit,{timeout:4000});
		await page.keyboard.sendCharacter("我改的计数比");await page.keyboard.press("Enter");
	},()=>row("ratio").links.find(l=>id(l)==="ratio").title==="我改的计数比","Inline rename");
	await click('[aria-label="整理探测计数"]');
	await change(()=>act("隐藏入口"),()=>row("count").links.some(l=>id(l)==="count"&&l.hidden),"Hide");
	await click('[aria-label="整理探测计数"]');
	await change(()=>act("恢复显示"),()=>!row("count").links.find(l=>id(l)==="count").hidden,"Restore");
	const base=order("route");
	await click('[aria-label="整理本节路线"]');
	assert.equal(await page.$eval("aside fieldset",el=>Array.from(el.querySelectorAll("button")).find(b=>b.textContent==="上移").disabled),true);
	await act("取消");
	await click('[aria-label="整理总结"]');
	assert.equal(await page.$eval("aside fieldset",el=>Array.from(el.querySelectorAll("button")).find(b=>b.textContent==="下移").disabled),true);
	await act("取消");
	console.log("First/last lecture limits OK");
	await click('[aria-label="整理探测计数"]');
	await act("修复原文");
	await page.waitForSelector('select[aria-label="关联计划节点"]');
	const binding=await page.$eval('select[aria-label="关联计划节点"]',el=>Array.from(el.options).find(o=>o.textContent.includes("核式模型")).value);
	await page.select('select[aria-label="关联计划节点"]',binding);
	await page.type('input[placeholder="输入原文片段筛选"]',"extra");
	await click('aside button[aria-pressed][title*="对应原文 extra"]');
	await change(()=>act("保存"),()=>row("route").links.some(l=>l.title==="探测计数"&&l.nodeId==="prev"&&id(l)==="extra"),"Rebind node and source");
	await undo(()=>order("route")===base);
	await change(()=>mouse(grip("薄靶近似"),byTitle("总结"),true),()=>order("route").endsWith("review,extra"),"Drop after the last entry");
	await undo(()=>order("route")===base);
	await change(()=>mouse(grip("薄靶近似"),byTitle("碰撞参数 · 第2次")),()=>order("route").includes("geo,extra,again"),"Interleave repeated explanations");
	await act("完成");
	const titles=await page.$$eval(unit,els=>els.map(b=>b.title));
	assert.equal(titles.indexOf("碰撞参数 · 第2次"),titles.indexOf("薄靶近似")+1);
	await act("编辑");
	await undo(()=>order("route")===base);
	await change(()=>mouse(grip("探测计数"),byTitle("薄靶近似")),()=>order("route").includes("count,extra"),"Drag a lecture");
	await undo(()=>order("route")===base);
	const first='section[data-testid=outline-chapter]:first-of-type',last='section[data-testid=outline-chapter]:last-of-type';
	await change(()=>mouse(last+' > div[draggable=true] button:nth-child(2)',first+' > [draggable=true] button:nth-child(2)'),
		()=>rows()[0].chapter==="第1章","Drag chapter");
	await undo(()=>rows()[0].chapter==="第2章");
	await change(()=>mouse(first+' > div[draggable=true] button:nth-child(2)',last+' > [draggable=true] button:nth-child(2)',true),
		()=>rows()[0].chapter==="第1章","Drag chapter down");
	await undo(()=>rows()[0].chapter==="第2章");
	const third='[data-testid=outline-row]:has('+menu+') '+head;
	const second='[data-testid=outline-row]:has([aria-label="小节菜单§2 核式模型"]) '+head;
	await change(()=>mouse(third,second),()=>rows()[1].links.some(l=>id(l)==="route"),"Reorder sections");
	await undo(()=>rows()[1].links[0].target.messageId==="prior");
	await change(()=>mouse(second,first+" "+head),()=>row("prior").chapter==="第2章","Cross-chapter move");
	await undo(()=>row("prior").chapter==="第1章");
	for(const t of ["薄靶近似","探测计数","我改的计数比"]) await click(handle(t));
	assert.equal(await page.$$eval('aside input[type=checkbox]:checked',els=>els.length),3);
	await shot("23-multiselect");
	await change(()=>mouse(grip("薄靶近似"),second),()=>order("prior")==="prior,extra,count,ratio","Drag three lessons together");
	await undo(()=>order("route")===base);
	await act("完成");
	await click('[aria-label="折叠§3 散射"]');
	await until(()=>page.$('[aria-label="展开§3 散射"]'));
	await delay(400);
	assert.ok(writes.every(w=>w.endsWith("/outline")));
}
