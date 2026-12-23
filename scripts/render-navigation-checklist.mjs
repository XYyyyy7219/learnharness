/** Render a self-contained, offline acceptance board from the checked-in task list.
 * Pass a local preview directory. Never embed user records, account data or logs. */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
const docs=fileURLToPath(new URL("../docs/",import.meta.url));
const dest=path.resolve(process.argv[2]);
const tasks="navigation-v2-checklist.md", evidence="navigation-v2-verification.md";
const md=fs.readFileSync(path.join(docs,tasks),"utf8");
const esc=s=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const groups=[];
for(const line of md.split(/\r?\n/)){
	const title=/^## (\d\d) (.+)$/.exec(line);
	if(title)groups.push({id:title[1],title:title[2],items:[]});
	if(/^\| \d\d\.\d\d /.test(line)){
		const fields=line.split("|").slice(1,-1).map(x=>x.trim());
		assert.equal(fields.length,6);
		const [id,prio,name,criterion,state,proof]=fields;
		assert.equal(id.slice(0,2),groups.at(-1).id);
		groups.at(-1).items.push({id,prio,name,criterion,state,proof});
	}
}
const items=groups.flatMap(g=>g.items);
assert.equal(groups.length,14);
assert.equal(items.length,137);
assert.equal(new Set(items.map(r=>r.id)).size,items.length);
const states=[...new Set(items.map(r=>r.state))];
const passed=r=>/通过|核验/.test(r.state);
const total=items.filter(passed).length;
const stats=state=>items.filter(r=>r.state===state).length;
const images=[
	["01-restored","从旧目录恢复具体标题"],["02-plan","小节标题打开原计划表"],
	["21-multiple","同一节点的五次讲解"],["22-versions","查看和选择小节版本"],
	["23-multiselect","一次整理多段补充"],["03-revisions","查看章计划的修订"],
	["05-pdf","讲解与教材页面"],["15-associate","关联作答证据"],
	["24-natural-plan","只说“开始学习第三节”后的计划"],["25-natural-lesson","同一轮独立的首讲开头"],
];
fs.mkdirSync(dest,{recursive:true});
for(const f of [tasks,evidence,"navigation-v2.md","release-0.9.5.md"])fs.copyFileSync(path.join(docs,f),path.join(dest,f));
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>学习导航 V2.0 · 开发与验收</title>
<style>
*{box-sizing:border-box}html{color-scheme:light;scroll-padding-top:94px}body{margin:0;background:#f5f6f8;color:#21314a;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif}a{color:#2d5983;text-underline-offset:4px}
main{max-width:1360px;margin:auto;padding:34px 40px 75px}header{display:grid;grid-template-columns:1.5fr 1fr;gap:40px;align-items:end}h1{font-size:clamp(26px,3vw,40px);margin:9px 0 5px;line-height:1.32;letter-spacing:-.03em}h2{font-size:21px;margin:0 0 14px;line-height:1.4}p{margin:0 0 10px}small,.meta{font-size:13px;color:#566480}
.kicker{color:#366463;font-size:13px;font-weight:700;letter-spacing:.12em}.score{border-radius:18px;background:#143f48;color:white;display:flex;justify-content:space-around;padding:20px;gap:20px}.score b{display:block;font:600 32px/1.3 system-ui}.score span{color:#d5e8e9;font-size:14px}
.note{display:flex;align-items:center;gap:20px;justify-content:space-between;border:1px solid #d5dfe6;border-radius:14px;padding:16px 22px;background:white;margin:24px 0 16px}.note p{margin:0}.note a{white-space:nowrap}.tools{position:sticky;top:0;background:#f5f6f8;z-index:1;display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:14px 0 18px}button,select,input{border:1px solid #c0ccd6;border-radius:9px;background:white;padding:9px 14px;color:inherit;font:inherit}input{flex:1;min-width:180px}button,select{cursor:pointer}button[aria-pressed=true],button:hover{background:#184f59;color:white}
.grid{display:grid;grid-template-columns:220px minmax(0,1fr);gap:28px}nav{position:sticky;align-self:start;top:85px;max-height:calc(100vh - 105px);overflow:auto}nav a{display:flex;align-items:baseline;gap:10px;text-decoration:none;font-size:14px;border-radius:7px;padding:7px}nav a:hover,nav a.active{background:#deeae9;color:#16434b}nav i,h2 i{font:600 13px ui-monospace,monospace;color:#527378}h2 i{font-size:18px;margin-right:12px}
section{margin-bottom:30px}section>div{background:#fff;border:1px solid #dde3eb;border-radius:14px;overflow:hidden}article{display:grid;align-items:start;grid-template-columns:65px 1fr 120px 1fr;gap:18px;padding:18px 20px}article+article{border-top:1px solid #e7ebef}article p{margin:3px 0 0;font-size:14px;color:#4a596e}.tag{font-size:13px;font-weight:600;justify-self:start;background:#e5f3ec;color:#205f48;padding:4px 10px;border-radius:7px}.pending .tag{color:#935619;background:#fff0d9}.later .tag{color:#59697b;background:#edf0f6}code{display:block;font-size:13px;color:#395676}
details{margin:14px 0 18px}summary{cursor:pointer;font-weight:600;color:#2e5c67}.shots{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:14px}.shots a{text-decoration:none;font-size:14px}.shots img{width:100%;aspect-ratio:1.6;object-fit:cover;object-position:top left;border-radius:8px;border:1px solid #ccd6df;display:block;margin-bottom:6px}footer{border-top:1px solid #d5dfe6;padding:16px 0;font-size:14px}footer a{margin-right:18px}
[hidden]{display:none!important}@media(max-width:980px){main{padding:20px}.grid,header{display:block}.score{margin-top:18px}.tools{position:static}nav{position:static;max-height:135px;margin-bottom:18px;column-count:2}article{grid-template-columns:62px 1fr 90px;gap:8px}article p:last-child{grid-column:2/-1}.note{display:block}.shots{grid-template-columns:repeat(2,1fr)}html{scroll-padding-top:10px}}@media print{.tools,nav,details{display:none}.grid{display:block}article{break-inside:avoid}}
</style></head><body><main><header><div><div class="kicker">LEARNHARNESS　/　个人版　·　本地 0.9.4</div>
<h1>学习导航 V2.0 × 教学规则 V2.3</h1>
<p>从小节计划回到课堂，按自己的习惯整理讲解。</p></div>
<div class="score"><div><b>137</b><span>开发与验收项</span></div><div><b>${total}</b><span>通过或核验</span></div><div><b>${137-total}</b><span>部分完成或暂缓</span></div></div></header>
<div class="note"><p><strong>12.02 独立实测</strong>　<a href="verification/24-natural-plan.png">只说“开始学习第三节”后的计划</a>　<a href="verification/25-natural-lesson.png">单独定位的首讲</a><br><small>正式版从原桌面快捷方式打开。若想练习拖放和撤销，可运行旁边的 <code style="display:inline">Demo.cmd</code>，两份示例均为隔离合成数据。</small></p>
<a href="navigation-v2-verification.md">打开验收记录 ↗</a></div>
<details><summary>查看桌面实测截图　·　点击图片查看原图</summary><div class="shots">
${images.map(([file,title])=>'<a target="_blank" rel="noopener" href="verification/'+file+'.png"><img loading="lazy" src="verification/'+file+'.png" alt="'+title+'">'+title+'</a>').join("")}
</div></details>
<div class="tools"><input id="query" type="search" aria-label="筛选任务" placeholder="搜索编号、功能或证据，例如 04.02、拖动、旧目录">
<select id="status" aria-label="按状态筛选"><option value="">全部状态</option>${states.map(s=>'<option value="'+esc(s)+'">'+esc(s)+' · '+stats(s)+'</option>').join("")}</select>
<select id="priority" aria-label="按级别筛选"><option value="">全部级别</option><option>P0</option><option>P1</option></select>
<button id="left" aria-pressed="false">仅看剩余</button><button id="reset">重置</button>
<span aria-live="polite" class="meta" id="num"></span></div>
<div class="grid"><nav aria-label="分组">${groups.map(g=>'<a href="#g'+g.id+'"><i>'+g.id+'</i>'+esc(g.title)+'</a>').join("")}</nav>
<div><p id="empty" hidden>没有匹配项，试试重置筛选。</p>
${groups.map(g=>'<section id="g'+g.id+'"><h2><i>'+g.id+'</i>'+esc(g.title)+'</h2><div>'+g.items.map(r=>
'<article data-priority="'+r.prio+'" data-state="'+esc(r.state)+'" class="'+(passed(r)?'done':r.state==='暂不发布'?'later':'pending')+'"><div><code>'+r.id+'</code><small>'+r.prio+'</small></div><div><strong>'+esc(r.name)+'</strong><p>'+esc(r.criterion)+'</p></div><span class="tag">'+esc(r.state)+'</span><p>'+esc(r.proof)+'</p></article>').join("")+'</div></section>').join("")}
</div></div><footer><a href="navigation-v2-checklist.md">清单原文</a><a href="navigation-v2-verification.md">证据索引与验证边界</a><a href="#top">返回顶部 ↑</a>
<p>实教通过仅代表本次合成教材样本。正式档案已备份并只读核对。本次仅更新本地，暂不发布 GitHub 或 Releases。</p></footer></main>
<script>
const by=id=>document.getElementById(id);
const update=()=>{
 let n=0;
 for(const row of document.querySelectorAll('article')){
  row.hidden=(by('left').ariaPressed==='true'&&row.classList.contains('done'))||
   (by('priority').value&&by('priority').value!==row.dataset.priority)||
   (by('status').value&&by('status').value!==row.dataset.state)||
   !row.textContent.toLowerCase().includes(by('query').value.trim().toLowerCase());
  if(!row.hidden)n++;
 }
 for(const group of document.querySelectorAll('section')){
  group.hidden=!group.querySelector('article:not([hidden])');
  document.querySelector('nav a[href="#'+group.id+'"]').hidden=group.hidden;
 }
 by('num').textContent=n+' / 137';by('empty').hidden=!!n;
};
for(const id of ['query','status','priority'])by(id).addEventListener('input',update);
by('left').onclick=()=>{by('left').ariaPressed=String(by('left').ariaPressed!=='true');update();};
by('reset').onclick=()=>{for(const k of ['query','status','priority'])by(k).value='';by('left').ariaPressed='false';update()};
for(const a of document.querySelectorAll('nav a'))a.onclick=()=>{document.querySelector('nav .active')?.classList.remove('active');a.classList.add('active')};
update();
</script></body></html>`;
fs.writeFileSync(path.join(dest,"开发任务清单与验收.html"),html);
console.log({items:items.length,groups:groups.length,total,states:Object.fromEntries(states.map(s=>[s,stats(s)]))});
