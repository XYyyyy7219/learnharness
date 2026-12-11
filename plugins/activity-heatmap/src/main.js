const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><rect x="1" y="1" width="4" height="4" rx="1" opacity=".35"/><rect x="6" y="1" width="4" height="4" rx="1"/><rect x="11" y="1" width="4" height="4" rx="1" opacity=".6"/><rect x="1" y="6" width="4" height="4" rx="1"/><rect x="6" y="6" width="4" height="4" rx="1" opacity=".6"/><rect x="11" y="6" width="4" height="4" rx="1" opacity=".35"/><rect x="1" y="11" width="4" height="4" rx="1" opacity=".6"/><rect x="6" y="11" width="4" height="4" rx="1" opacity=".35"/><rect x="11" y="11" width="4" height="4" rx="1"/></svg>';

const COLORS = [
	{ key: "emerald", label: "翠绿", value: "#10b981" },
	{ key: "blue", label: "蓝色", value: "#3b82f6" },
	{ key: "violet", label: "紫色", value: "#8b5cf6" },
	{ key: "amber", label: "琥珀色", value: "#f59e0b" },
	{ key: "rose", label: "玫红色", value: "#f43f5e" },
];
const FILTERS = [
	{ key: "all", label: "全部" },
	{ key: "teach", label: "教学" },
	{ key: "practice", label: "练习" },
];
const MONTHS = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];
const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const TYPE_NAMES = [["条消息", "条消息"], ["次作答", "次作答"], ["次练习提交", "次练习提交"]];
const DAY_MS = 86400000;

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (date) => date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
const dateOfKey = (key) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };
const dayNumber = (key) => { const [y, m, d] = key.split("-").map(Number); return Math.round(Date.UTC(y, m - 1, d) / DAY_MS); };
const mondayIndex = (date) => (date.getDay() + 6) % 7;
const plural = (n, [one, many]) => n + " " + (n === 1 ? one : many);
const longDate = (date) => date.toLocaleDateString("zh-CN", { weekday: "long", year: "numeric", month: "long", day: "numeric" });

const MILESTONES = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];
const FOCUS_GAP_MS = 15 * 60 * 1000;
const number = (n) => n.toLocaleString("zh-CN");
const duration = (ms) => {
	const minutes = Math.round(ms / 60000);
	if (minutes < 60) return minutes + " 分钟";
	return Math.floor(minutes / 60) + " 小时 " + pad(minutes % 60) + " 分钟";
};
const shortDate = (date) => date.toLocaleDateString("zh-CN", { month: "short", day: "numeric" });

/** Facts about the learner, recomputed from the event rows on every refresh. */
function computeFacts(events, days, streak, graph) {
	const facts = [];
	if (!events.length) return facts;
	const sorted = events.slice().sort((a, b) => a[0] - b[0]);
	const now = new Date();
	const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayIndex(now)).getTime();
	const lastWeekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayIndex(now) - 7).getTime();

	// Focused time: gaps between consecutive actions, ignoring long breaks.
	let focus = 0, focusWeek = 0;
	for (let i = 1; i < sorted.length; i++) {
		const gap = sorted[i][0] - sorted[i - 1][0];
		if (gap > FOCUS_GAP_MS) continue;
		focus += gap;
		if (sorted[i][0] >= weekStart) focusWeek += gap;
	}
	if (focus >= 60000) facts.push({ label: "专注时长", value: "≈ " + duration(focus),
		detail: focusWeek >= 60000 && focusWeek < focus ? duration(focusWeek) + "（本周）" : "累计活动间隔，超过 15 分钟的休息不计" });

	// This week against last week.
	let thisWeek = 0, lastWeek = 0;
	for (const [at] of sorted) { if (at >= weekStart) thisWeek++; else if (at >= lastWeekStart) lastWeek++; }
	let weekDetail;
	if (lastWeek === 0) weekDetail = sorted[0][0] >= weekStart ? "这是有记录的第一周，可作为以后比较的基准" : "上周暂无记录，本周已经重新开始";
	else if (thisWeek > lastWeek) weekDetail = "比上周多 " + number(thisWeek - lastWeek) + " 次，上周共 " + number(lastWeek);
	else if (thisWeek === lastWeek) weekDetail = "已追平上周，再学习一次即可超过";
	else weekDetail = number(lastWeek - thisWeek + 1) + " 次即可超过上周的 " + number(lastWeek);
	facts.push({ label: "本周", value: plural(thisWeek, ["次活动", "次活动"]), detail: weekDetail,
		progress: lastWeek ? Math.min(1, thisWeek / lastWeek) : undefined });

	// Answers and the next milestone.
	const answers = sorted.filter((e) => e[2] === 1).length;
	if (answers) {
		const next = MILESTONES.find((m) => m > answers);
		const previous = [...MILESTONES].reverse().find((m) => m <= answers) || 0;
		facts.push({ label: "已回答的问题", value: number(answers),
			detail: next ? number(next - answers) + " 次即可达到 " + number(next) : "已达到所有里程碑",
			progress: next ? (answers - previous) / (next - previous) : 1 });
	}

	// Words written in the learner's own voice.
	const written = sorted.reduce((sum, e) => sum + (e[3] || 0), 0);
	if (written) {
		const pages = written / 300;
		facts.push({ label: "用自己的话解释", value: number(written) + " 词",
			detail: pages >= 1 ? "大约 " + (pages >= 10 ? Math.round(pages) : pages.toFixed(1)) + " 页自主讲解" : "通过打字或语音记录的思考过程" });
		const longest = sorted.reduce((top, e) => ((e[3] || 0) > (top[3] || 0) ? e : top), sorted[0]);
		if ((longest[3] || 0) >= 20) facts.push({ label: "最长作答", value: number(longest[3]) + " 词",
			detail: "作答于 " + shortDate(new Date(longest[0])) });
	}

	// Knowledge graph size.
	if (graph && graph.propositions) facts.push({ label: "知识图谱", value: plural(graph.propositions, ["个概念", "个概念"]),
		detail: graph.chains ? plural(graph.chains, ["条推理链连接这些概念", "条推理链连接这些概念"]) + "" : "来自你的教学会话" });

	// Rhythm: when the learner tends to study.
	const hours = new Array(24).fill(0), weekdays = new Array(7).fill(0);
	for (const [at] of sorted) { const d = new Date(at); hours[d.getHours()]++; weekdays[mondayIndex(d)]++; }
	const peakHour = hours.indexOf(Math.max(...hours));
	const peakDay = weekdays.indexOf(Math.max(...weekdays));
	const persona = peakHour >= 5 && peakHour < 9 ? "清晨学习" : peakHour < 12 && peakHour >= 9 ? "上午学习"
		: peakHour >= 12 && peakHour < 17 ? "下午学习" : peakHour >= 17 && peakHour < 21 ? "晚间学习" : "深夜学习";
	const fullDays = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];
	facts.push({ label: "学习节奏", value: persona, detail: "最常学习的时间是 " + pad(peakHour) + ":00，最活跃的日子是" + fullDays[peakDay] });

	// Consistency over the last 30 days.
	const today = dayNumber(keyOf(now));
	let recent = 0;
	for (const key of days.keys()) { const n = dayNumber(key); if (n > today - 30 && n <= today) recent++; }
	const first = new Date(sorted[0][0]);
	const since = today - dayNumber(keyOf(first));
	facts.push({ label: "近 30 天", value: recent + " 天有学习活动",
		detail: since === 0 ? "今天开始学习" : "已学习 " + plural(since + 1, ["天", "天"]) + "，始于 " + shortDate(first),
		progress: recent / 30 });

	// Streak record.
	if (streak.current > 0) facts.push({ label: "连续学习纪录",
		value: streak.current >= streak.longest ? "个人最佳" : plural(streak.longest - streak.current + 1, ["天", "天"]) + "后可刷新纪录",
		detail: streak.current >= streak.longest ? "本次连续学习 " + streak.current + " 天，是目前最长纪录" : "继续学习，挑战个人纪录 " + plural(streak.longest, ["天", "天"]) });

	// Honest signals.
	const graded = sorted.filter((e) => e[4] === 1 || e[4] === 2).length;
	const correct = sorted.filter((e) => e[4] === 1).length;
	if (graded >= 3) facts.push({ label: "选择题测评", value: Math.round((correct / graded) * 100) + "% 正确率",
		detail: "共完成 " + plural(graded, ["道测评题", "道测评题"]), progress: correct / graded });
	const unknown = sorted.filter((e) => e[4] === 3).length;
	if (unknown) facts.push({ label: "待理解的知识点", value: unknown + " 次回答「我不知道」",
		detail: "这些回答能帮助老师定位需要讲解的地方" });
	return facts;
}

function readPref(name, fallback) {
	try { return localStorage.getItem("activity-heatmap:" + name) || fallback; } catch { return fallback; }
}
function writePref(name, value) {
	try { localStorage.setItem("activity-heatmap:" + name, value); } catch { /* preference only */ }
}

function el(tag, className, text, parent) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined && text !== null) node.textContent = text;
	if (parent) parent.append(node);
	return node;
}

function mountHeatmap(ctx, container, signal) {
	let alive = !signal.aborted;
	let data = null;
	let year = new Date().getFullYear();
	let filter = readPref("filter", "all");
	let color = readPref("color", "emerald");
	let selected = null;
	let reloadTimer = null;
	let filtered = [];

	const root = el("div", "lh-heatmap", undefined, container);
	const applyColor = () => {
		const chosen = COLORS.find((c) => c.key === color) || COLORS[0];
		root.style.setProperty("--hm-accent", chosen.value);
	};
	applyColor();

	const toolbar = el("div", "hm-toolbar", undefined, root);
	const nav = el("div", "hm-nav", undefined, toolbar);
	const prev = el("button", "hm-btn hm-icon-btn", "‹", nav); prev.type = "button"; prev.setAttribute("aria-label", "上一年");
	const yearLabel = el("div", "hm-year", String(year), nav);
	const next = el("button", "hm-btn hm-icon-btn", "›", nav); next.type = "button"; next.setAttribute("aria-label", "下一年");
	const todayBtn = el("button", "hm-btn", "今天", nav); todayBtn.type = "button";

	const segments = el("div", "hm-segments", undefined, toolbar);
	segments.setAttribute("role", "group"); segments.setAttribute("aria-label", "会话类型");
	const segmentButtons = FILTERS.map((f) => {
		const b = el("button", "hm-segment", f.label, segments); b.type = "button";
		b.addEventListener("click", () => { filter = f.key; savePrefs(); selected = null; render(); });
		return [f.key, b];
	});

	const swatches = el("div", "hm-swatches", undefined, toolbar);
	swatches.setAttribute("role", "group"); swatches.setAttribute("aria-label", "热图配色");
	const swatchButtons = COLORS.map((c) => {
		const b = el("button", "hm-swatch", undefined, swatches); b.type = "button";
		b.style.background = c.value; b.title = c.label; b.setAttribute("aria-label", c.label + "配色");
		b.addEventListener("click", () => { color = c.key; savePrefs(); applyColor(); syncControls(); });
		return [c.key, b];
	});

	const status = el("p", "hm-status", "正在加载学习活动…", root);
	const body = el("div", "hm-body", undefined, root);
	const tooltip = el("div", "hm-tooltip", undefined, root); tooltip.hidden = true;

	prev.addEventListener("click", () => { year--; selected = null; render(); });
	next.addEventListener("click", () => { year++; selected = null; render(); });
	todayBtn.addEventListener("click", () => { year = new Date().getFullYear(); selected = keyOf(new Date()); render(); });

	function syncControls() {
		yearLabel.textContent = String(year);
		next.disabled = year >= new Date().getFullYear();
		for (const [key, b] of segmentButtons) b.setAttribute("aria-pressed", String(key === filter));
		for (const [key, b] of swatchButtons) b.setAttribute("aria-pressed", String(key === color));
	}

	/** Bucket the filtered events by local day. */
	function aggregate() {
		const days = new Map();
		filtered = [];
		for (const event of data.events) {
			const [at, sessionIndex, type] = event;
			const session = data.sessions[sessionIndex];
			if (!session || (filter !== "all" && session.kind !== filter)) continue;
			filtered.push(event);
			const date = new Date(at);
			const key = keyOf(date);
			let day = days.get(key);
			if (!day) { day = { total: 0, types: [0, 0, 0], sessions: new Map(), hours: new Array(24).fill(0) }; days.set(key, day); }
			day.total++; day.types[type]++; day.hours[date.getHours()]++;
			day.sessions.set(sessionIndex, (day.sessions.get(sessionIndex) || 0) + 1);
		}
		return days;
	}

	function streaks(days) {
		const numbers = [...days.keys()].map(dayNumber).sort((a, b) => a - b);
		const active = new Set(numbers);
		let longest = 0, run = 0, previous = null;
		for (const n of numbers) {
			run = previous !== null && n === previous + 1 ? run + 1 : 1;
			if (run > longest) longest = run;
			previous = n;
		}
		const today = dayNumber(keyOf(new Date()));
		const doneToday = active.has(today);
		let cursor = doneToday ? today : today - 1, current = 0;
		while (active.has(cursor)) { current++; cursor--; }
		return { current, longest, doneToday };
	}

	function tile(parent, label, value, hint) {
		const box = el("div", "hm-tile", undefined, parent);
		el("div", "hm-tile-label", label, box);
		el("div", "hm-tile-value", value, box);
		if (hint) el("div", "hm-tile-hint", hint, box);
		return box;
	}

	function bars(parent, title, labels, values, describe) {
		const card = el("div", "hm-card", undefined, parent);
		el("h3", "hm-card-title", title, card);
		const chart = el("div", "hm-bars", undefined, card);
		const max = Math.max(1, ...values);
		values.forEach((value, i) => {
			const column = el("div", "hm-bar-col", undefined, chart);
			column.title = describe(i, value);
			const track = el("div", "hm-bar-track", undefined, column);
			const bar = el("div", "hm-bar", undefined, track);
			bar.style.height = (value ? Math.max(4, (value / max) * 100) : 0) + "%";
			el("div", "hm-bar-label", labels[i], column);
		});
	}

	function render() {
		syncControls();
		if (!data) return;
		body.replaceChildren();
		const days = aggregate();
		const todayKey = keyOf(new Date());
		const yearDays = [...days.entries()].filter(([key]) => key.startsWith(year + "-"));
		const yearTotal = yearDays.reduce((sum, [, day]) => sum + day.total, 0);
		const best = yearDays.reduce((top, entry) => (!top || entry[1].total > top[1].total ? entry : top), null);
		const allMax = Math.max(1, ...[...days.values()].map((day) => day.total));
		const streak = streaks(days);

		status.hidden = data.events.length > 0;
		if (!data.events.length) status.textContent = "暂无学习活动。在会话中回答问题后，记录会显示在这里。";

		// Stat tiles
		const tiles = el("div", "hm-tiles", undefined, body);
		tile(tiles, "当前连续学习", plural(streak.current, ["天", "天"]),
			streak.current === 0 ? "今天学习即可开始记录" : streak.doneToday ? "今天已学习" : "今天继续学习即可延续纪录");
		tile(tiles, "最长连续学习", plural(streak.longest, ["天", "天"]));
		tile(tiles, "学习天数 · " + year, String(yearDays.length));
		tile(tiles, "活动次数 · " + year, String(yearTotal),
			yearDays.length ? "≈ " + Math.round(yearTotal / yearDays.length) + " 次／活跃日" : undefined);
		tile(tiles, "最活跃的一天", best ? String(best[1].total) : "–",
			best ? dateOfKey(best[0]).toLocaleDateString("zh-CN", { month: "short", day: "numeric" }) : undefined);

		// Heatmap grid
		const card = el("div", "hm-card", undefined, body);
		const scroller = el("div", "hm-scroller", undefined, card);
		const grid = el("div", "hm-grid", undefined, scroller);
		grid.setAttribute("role", "grid"); grid.setAttribute("aria-label", "学习活动 · " + year);
		[0, 2, 4].forEach((row) => {
			const label = el("div", "hm-weekday", WEEKDAYS[row], grid);
			label.style.gridRow = String(row + 2); label.style.gridColumn = "1";
		});
		const first = new Date(year, 0, 1);
		const offset = mondayIndex(first);
		let lastMonthColumn = -10;
		for (let cursor = new Date(first); cursor.getFullYear() === year; cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1)) {
			const dayOfYear = Math.round((Date.UTC(year, cursor.getMonth(), cursor.getDate()) - Date.UTC(year, 0, 1)) / DAY_MS);
			const column = Math.floor((dayOfYear + offset) / 7) + 2;
			const row = mondayIndex(cursor) + 2;
			const key = keyOf(cursor);
			if (cursor.getDate() === 1 && column - lastMonthColumn >= 3) {
				const month = el("div", "hm-month", MONTHS[cursor.getMonth()], grid);
				month.style.gridRow = "1"; month.style.gridColumn = column + " / span 3";
				lastMonthColumn = column;
			}
			const day = days.get(key);
			const total = day ? day.total : 0;
			const level = total ? Math.min(4, Math.ceil((total / allMax) * 4)) : 0;
			const cell = el("div", "hm-cell hm-l" + level, undefined, grid);
			cell.style.gridRow = String(row); cell.style.gridColumn = String(column);
			cell.dataset.key = key;
			cell.setAttribute("role", "gridcell");
			cell.setAttribute("aria-label", longDate(cursor) + ": " + plural(total, ["次活动", "次活动"]));
			if (key === todayKey) cell.classList.add("hm-today");
			if (key > todayKey) cell.classList.add("hm-future");
			if (key === selected) cell.classList.add("hm-selected");
		}
		const focusCell = grid.querySelector(selected ? ".hm-selected" : ".hm-today");
		if (focusCell && scroller.scrollWidth > scroller.clientWidth) scroller.scrollLeft = focusCell.offsetLeft - scroller.clientWidth / 2;
		const legend = el("div", "hm-legend", undefined, card);
		el("span", undefined, "少", legend);
		for (let level = 0; level <= 4; level++) el("span", "hm-cell hm-l" + level, undefined, legend);
		el("span", undefined, "多", legend);

		const describeDay = (key) => {
			const day = days.get(key);
			const date = longDate(dateOfKey(key));
			return day ? plural(day.total, ["次活动", "次活动"]) + " · " + date : "暂无活动 · " + date;
		};
		grid.addEventListener("mouseover", (event) => {
			const cell = event.target.closest && event.target.closest(".hm-cell");
			if (!cell || !cell.dataset.key) { tooltip.hidden = true; return; }
			tooltip.textContent = describeDay(cell.dataset.key);
			tooltip.hidden = false;
			const rootBox = root.getBoundingClientRect(), box = cell.getBoundingClientRect();
			const left = Math.min(Math.max(box.left + box.width / 2 - rootBox.left, 90), rootBox.width - 90);
			tooltip.style.left = left + "px";
			tooltip.style.top = (box.top - rootBox.top - 8) + "px";
		});
		grid.addEventListener("mouseleave", () => { tooltip.hidden = true; });
		grid.addEventListener("click", (event) => {
			const cell = event.target.closest && event.target.closest(".hm-cell");
			if (!cell || !cell.dataset.key) return;
			selected = selected === cell.dataset.key ? null : cell.dataset.key;
			tooltip.hidden = true;
			render();
		});

		// Selected day detail
		if (selected) {
			const detail = el("div", "hm-card hm-detail", undefined, body);
			el("h3", "hm-card-title", longDate(dateOfKey(selected)), detail);
			const day = days.get(selected);
			if (!day) {
				el("p", "hm-muted", selected > todayKey ? "日期尚未到来。" : "当天暂无学习活动。", detail);
			} else {
				const parts = day.types.map((n, i) => (n ? plural(n, TYPE_NAMES[i]) : null)).filter(Boolean);
				el("p", "hm-muted", parts.join(" · "), detail);
				const list = el("div", "hm-sessions", undefined, detail);
				for (const [sessionIndex, count] of [...day.sessions.entries()].sort((a, b) => b[1] - a[1])) {
					const session = data.sessions[sessionIndex];
					const row = el("button", "hm-session", undefined, list); row.type = "button";
					el("span", "hm-session-kind", session.kind === "practice" ? "练习" : "教学", row);
					el("span", "hm-session-title", session.title, row);
					el("span", "hm-session-count", plural(count, ["次活动", "次活动"]), row);
					row.addEventListener("click", () => ctx.app.openSession(session.id));
				}
			}
		}

		// Facts about the learner (all time, for the chosen session type)
		const facts = computeFacts(filtered, days, streak, data.graph);
		if (facts.length) {
			const about = el("section", "hm-about", undefined, body);
			const heading = el("div", "hm-about-head", undefined, about);
			el("h3", "hm-card-title", "学习概览", heading);
			el("span", "hm-muted", "全部记录 · 随学习更新", heading);
			const factGrid = el("div", "hm-facts", undefined, about);
			for (const fact of facts) {
				const box = el("div", "hm-fact", undefined, factGrid);
				el("div", "hm-tile-label", fact.label, box);
				el("div", "hm-fact-value", fact.value, box);
				el("div", "hm-tile-hint", fact.detail, box);
				if (typeof fact.progress === "number") {
					const track = el("div", "hm-progress", undefined, box);
					el("div", "hm-progress-fill", undefined, track).style.width = Math.round(Math.max(0, Math.min(1, fact.progress)) * 100) + "%";
				}
			}
		}

		// Rhythm charts for the selected year
		const weekdayTotals = new Array(7).fill(0), hourTotals = new Array(24).fill(0);
		for (const [key, day] of yearDays) {
			weekdayTotals[mondayIndex(dateOfKey(key))] += day.total;
			day.hours.forEach((n, hour) => { hourTotals[hour] += n; });
		}
		const charts = el("div", "hm-charts", undefined, body);
		bars(charts, "按星期 · " + year, WEEKDAYS, weekdayTotals, (i, n) => WEEKDAYS[i] + ": " + plural(n, ["次活动", "次活动"]));
		bars(charts, "按小时 · " + year, hourTotals.map((_, hour) => (hour % 6 === 0 ? pad(hour) : "")), hourTotals,
			(hour, n) => pad(hour) + ":00–" + pad(hour) + ":59: " + plural(n, ["次活动", "次活动"]));

		el("p", "hm-footnote", "发送消息、回答问题或提交练习均计为一次活动。方格颜色越深，当天的活动越多。", body);
	}

	function savePrefs() {
		writePref("color", color); writePref("filter", filter);
		ctx.call("setPrefs", { color, filter }).catch(() => { /* still applied for this visit */ });
	}
	async function loadPrefs() {
		try {
			const prefs = await ctx.call("getPrefs", {});
			if (!alive || !prefs) return;
			color = prefs.color; filter = prefs.filter;
			applyColor(); render();
		} catch { /* keep defaults */ }
	}

	async function load() {
		try {
			const result = await ctx.call("activity", {});
			if (!alive) return;
			data = result;
			render();
		} catch (error) {
			if (!alive) return;
			status.hidden = false;
			status.textContent = "无法加载学习活动：" + (error instanceof Error ? error.message : String(error));
		}
	}
	const scheduleReload = () => {
		if (!alive) return;
		clearTimeout(reloadTimer);
		reloadTimer = setTimeout(load, 1500);
	};
	const offEvent = ctx.onAppEvent((event) => { if (event && event.type === "turn-settled") scheduleReload(); });
	const offResync = ctx.onResync(scheduleReload);

	syncControls();
	loadPrefs().then(load);

	return () => {
		alive = false;
		clearTimeout(reloadTimer);
		offEvent(); offResync();
		container.replaceChildren();
	};
}

export function activate(ctx) {
	ctx.registerView({
		id: "heatmap",
		name: "学习活动",
		mount: (container, signal) => mountHeatmap(ctx, container, signal),
	});
	ctx.registerAction({ id: "open", name: "学习活动热图", icon: ICON, run: () => ctx.app.openView("heatmap") });
	ctx.placeAction({ id: "sidebar-open", actionId: "open", location: "sidebar" });
	ctx.placeAction({ id: "graph-open", actionId: "open", location: "graph" });
}
