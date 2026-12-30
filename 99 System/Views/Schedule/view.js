/*
 * Personal OS · 日程（Schedule）
 *
 * 一个独立于工作台的 Outlook 式「日期 × 时间」界面：
 *   - 日 / 工作周 / 周 / 月 / 议程 五种视图，时间格上按开始-结束时间摆放任务块
 *   - 拖拽改时间、拖底边改时长、从待安排栏拖到格子上排期、空白处拖选就地新建
 *   - 右键菜单（含子菜单与纯键盘操作）覆盖时间块 / 全天 chip / 月 chip / 议程行 / 待安排
 *   - 右侧检查器做快速修改，弹窗做完整编辑，删除/移动/改时间都能撤销
 *   - 导出 .ics，可以直接喂给 Outlook / 系统日历
 *
 * 数据层完全复用 99 System/Services/task-service.js，不改动工作台任何文件。
 * 时间存在任务行已有的 inline 字段机制里：[start:: 09:00] [end:: 10:30]。
 * task-service 的 metadata 是通用键值循环，所以这两个字段天然往返，无需改服务。
 *
 * 生命周期：Dataview 每次刷新都会 container.innerHTML = "" 再重跑本脚本。
 * 所以实例挂在 window 上复用 —— 同一个 container 就把保留的 root 重新挂回去、
 * 只刷数据；这样滚动位置、选中项、正在进行的拖拽都不会被刷新打断。
 */

dv.container.classList.add("pos-schedule-host");

// Obsidian 给每个代码块右上角挂的「编辑」铅笔，正好压在本视图顶栏的「新建」上。
// 只收掉本块那一颗（源码模式随时能改这三行），卸载时还原。
const embedActions = dv.container.closest(".cm-embed-block")?.querySelector(":scope > .embed-actions");
const embedActionsDisplay = embedActions?.style.display ?? "";
if (embedActions) embedActions.style.display = "none";

const TASK_SERVICE_PATH = "99 System/Services/task-service.js";
const DATE_FIELD_PATH = "99 System/Services/date-field.js";
const ICON_DATA_PATH = "99 System/Assets/Lucide/package/icon-nodes.json";
const PREF_KEY = "pos-schedule-prefs-v1";
const INSTANCE_KEY = "__posScheduleInstance";
const SCHEDULE_PAGE = "00 Home/日程.md";

// 右键菜单的状态提到最前面：onResize / onWindowBlur 可能在首个 await 期间就触发，
// 放在后面会踩 let 的暂时性死区。
let menuLayer = null;
let menuStack = [];
let menuHoverTimer = 0;

// 服务文件最外层是 `(function factory(app){…})`，所以要先 () 取出工厂，再传 app
const taskServiceFactory = new Function(
    `return ${await app.vault.adapter.read(TASK_SERVICE_PATH)}`
)();
const taskService = taskServiceFactory(app);
const dateKitFactory = new Function(
    `return ${await app.vault.adapter.read(DATE_FIELD_PATH)}`
)();
const dateKit = dateKitFactory(app);

// ===== 图标：沿用工作台那套本地 Lucide，不依赖网络 =====
async function loadIconApi() {
    if (window.personalOsLocalIconApi) return window.personalOsLocalIconApi;
    try {
        const iconNodes = JSON.parse(await app.vault.adapter.read(ICON_DATA_PATH));
        const ns = "http://www.w3.org/2000/svg";
        const api = {
            setIcon(element, iconId) {
                const nodes = iconNodes[iconId];
                if (!nodes) throw new Error(`Unknown icon: ${iconId}`);
                const svg = document.createElementNS(ns, "svg");
                for (const [key, value] of Object.entries({
                    viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
                    "stroke-width": "2", "stroke-linecap": "round",
                    "stroke-linejoin": "round", "aria-hidden": "true"
                })) svg.setAttribute(key, value);
                for (const [tag, values] of nodes) {
                    const child = document.createElementNS(ns, tag);
                    for (const [key, value] of Object.entries(values)) child.setAttribute(key, value);
                    svg.appendChild(child);
                }
                element.replaceChildren(svg);
            }
        };
        window.personalOsLocalIconApi = api;
        return api;
    } catch (error) {
        return {};
    }
}
const iconApi = await loadIconApi();

function hydrateIcons(scope) {
    if (typeof iconApi.setIcon !== "function") return;
    for (const element of scope.querySelectorAll("[data-ic]")) {
        if (element.dataset.icDone === "1") continue;
        element.dataset.icDone = "1";
        try {
            iconApi.setIcon(element, element.dataset.ic);
        } catch (error) {
            element.textContent = "◫";
        }
    }
}

function ic(name, extra = "") {
    return `<span class="ps-ic ${extra}" data-ic="${name}" aria-hidden="true"></span>`;
}

// ===== 基础工具 =====
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}
const pad2 = value => String(value).padStart(2, "0");
function dateKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}
function fromKey(key) {
    const [y, m, d] = String(key).split("-").map(Number);
    return new Date(y, m - 1, d);
}
const todayKey = () => dateKey(new Date());
function shiftDays(key, days) {
    const date = fromKey(key);
    date.setDate(date.getDate() + days);
    return dateKey(date);
}
function startOfWeek(key) {
    const date = fromKey(key);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return dateKey(date);
}
function startOfMonth(key) { return `${key.slice(0, 7)}-01`; }
function daysInMonth(key) {
    const date = fromKey(key);
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
}
const DOW = ["日", "一", "二", "三", "四", "五", "六"];
const dowOf = key => DOW[fromKey(key).getDay()];
const isWeekend = key => [0, 6].includes(fromKey(key).getDay());
function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }

const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
function minutesOf(value) {
    const match = String(value ?? "").trim().match(TIME_RE);
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
}
function hhmm(minutes) {
    const safe = clamp(Math.round(minutes), 0, 1439);
    return `${pad2(Math.floor(safe / 60))}:${pad2(safe % 60)}`;
}
function durationLabel(minutes) {
    if (minutes <= 0) return "0 分钟";
    const h = Math.floor(minutes / 60), m = minutes % 60;
    if (h && m) return `${h} 小时 ${m} 分`;
    if (h) return `${h} 小时`;
    return `${m} 分钟`;
}
function rangeLabel(start, end) { return `${hhmm(start)} – ${hhmm(end)}`; }
function longDate(key) {
    const date = fromKey(key);
    return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}
function shortDate(key) {
    const date = fromKey(key);
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

// ===== 模块与配色 =====
const registeredModules = Array.from(dv.pages('"99 System/Module Registry"'))
    .map(module => ({
        id: String(module.id ?? ""),
        name: String(module.name ?? "未命名模块"),
        iconId: String(module.icon_id ?? ""),
        order: Number(module.order) || 0,
        enabled: module.enabled === undefined ? true : String(module.enabled).toLowerCase() !== "false",
        isTemporary: String(module.is_temporary ?? "").toLowerCase() === "true",
        subcategories: (Array.isArray(module.subcategories)
            ? module.subcategories
            : String(module.subcategories ?? "").split(/[,，、]/)
        ).map(item => String(item).trim()).filter(Boolean)
    }))
    .filter(module => module.id && module.name)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "zh-CN"));

const moduleById = new Map(registeredModules.map(module => [module.id, module]));
const moduleByName = new Map(registeredModules.map(module => [module.name, module]));

// 每个模块一个色相：日程靠颜色区分"这是哪一类事"，优先级另外用红/琥珀/绿表达。
// 七十节（2026-12-27）：色板改低饱和暖族贴合全库暖纸＋苔绿浅色；旧学术蓝让托盘左边框一片冷蓝。
const MODULE_HUES = {
    temporary: { base: "#7d9a48", deep: "#55702c", soft: "#edf3dc", label: "学术苔绿" },
    research: { base: "#a06a8c", deep: "#7c4a6c", soft: "#f4eaf1", label: "进阶绛紫" },
    reading: { base: "#d99a3e", deep: "#a9640c", soft: "#fdf1de", label: "人际琥珀" },
    fitness: { base: "#c2687f", deep: "#9c4460", soft: "#f7e9ee", label: "爱好玫红" },
    finance: { base: "#4f9484", deep: "#357063", soft: "#e4f2ee", label: "其他青碧" }
};
const FALLBACK_HUE = { base: "#8a8272", deep: "#6b6455", soft: "#f0ece2", label: "未分类" };
function hueOf(moduleId) { return MODULE_HUES[moduleId] ?? FALLBACK_HUE; }
function moduleOf(task) {
    return moduleById.get(task.module_id)
        ?? moduleByName.get(task.module)
        ?? { id: task.module_id || "unknown", name: task.module || "未分类", iconId: "", subcategories: [] };
}
const PRIORITY_LABEL = { P0: "P0 紧急", P1: "P1 重要", P2: "P2 常规" };

// ===== 任务读取 =====
function startOf(task) { return minutesOf(task.metadata?.start); }
function endOf(task) {
    const start = startOf(task);
    if (start === null) return null;
    const end = minutesOf(task.metadata?.end);
    // 只写了开始没写结束：按一小时算，别让它变成 0 高度的幽灵块
    return end === null ? Math.min(1439, start + 60) : end;
}
function isTimed(task) { return startOf(task) !== null; }
function kindOf(task) { return String(task.metadata?.kind ?? ""); }
function isGoal(task) { return kindOf(task) === "goal"; }
function isDaily(task) { return kindOf(task) === "daily"; }
function isOverdue(task) { return !task.completed && task.date && task.date < todayKey(); }
function goalTitleOf(task, index) {
    if (!task.goal_id) return "";
    return index.get(task.goal_id)?.title ?? "";
}

// ===== 偏好（真实持久化，刷新/重开都记得） =====
// 视图清单只在这里定义一次：顶栏按钮、数字/字母快捷键、状态栏说明都从它派生，
// 免得加了「工作周」却漏改某一处。
const VIEW_META = [
    // 日/工作周已按用户要求删除（2026-12-27）：只留周/月/议程；旧存储里的 day/workweek 由 loadPrefs 回落到 week
    { id: "week", label: "周", icon: "calendar-range", key: "1", letter: "w", hint: "周视图：以锚点日居中的七列，横滑 / Shift+滚轮换日期，竖滚轮滚时间" },
    { id: "month", label: "月", icon: "grid-3x3", key: "2", letter: "m", hint: "月视图：看整月分布，拖 chip 改期" },
    { id: "agenda", label: "议程", icon: "list", key: "3", letter: "a", hint: "议程：按时间顺序读未来两周" }
];
const VIEW_IDS = VIEW_META.map(view => view.id);
const VIEW_KEYS = Object.fromEntries(VIEW_META.flatMap(view => [[view.key, view.id], [view.letter, view.id]]));
const DEFAULT_PREFS = {
    view: "week",
    anchor: todayKey(),
    hourHeight: 56,
    workStart: 7,
    workEnd: 23,
    snap: 30,
    showWeekend: true,
    showCompleted: true,
    modules: [],
    priorities: [],
    query: "",
    assistDay: todayKey(),
    assistStart: 9,
    assistLength: 60
};
function loadPrefs() {
    try {
        const raw = JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}");
        const merged = { ...DEFAULT_PREFS, ...raw };
        if (!VIEW_IDS.includes(merged.view)) merged.view = "week";
        // 重新打开一律落在今天（Outlook 的行为）；视图/筛选/时间格设置才跨会话保留。
        // 同一次会话里的 Dataview 重绘走 window 单例，不会丢当前位置。
        merged.anchor = todayKey();
        if (!dateKit.validKey(merged.assistDay)) merged.assistDay = todayKey();
        if (merged.assistDay < todayKey()) merged.assistDay = todayKey();
        merged.hourHeight = clamp(Number(merged.hourHeight) || 56, 34, 120);
        merged.workStart = clamp(Number(merged.workStart) || 7, 0, 23);
        merged.workEnd = clamp(Number(merged.workEnd) || 23, merged.workStart + 1, 24);
        // 半小时一格固定（用户要求），不再随存储/齿轮可变
        merged.snap = 30;
        merged.modules = Array.isArray(merged.modules) ? merged.modules : [];
        merged.priorities = Array.isArray(merged.priorities) ? merged.priorities : [];
        merged.query = String(merged.query ?? "");
        merged.assistStart = clamp(Number(merged.assistStart) || 9, 0, 23);
        merged.assistLength = [30, 45, 60, 90, 120].includes(Number(merged.assistLength)) ? Number(merged.assistLength) : 60;
        return merged;
    } catch (error) {
        return { ...DEFAULT_PREFS };
    }
}
function savePrefs(prefs) {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (error) { /* 隐私模式下写不进也不影响使用 */ }
}

// ===== 实例复用 =====
const previous = window[INSTANCE_KEY];
if (previous && previous.container === dv.container) {
    // Dataview 刚把 container.innerHTML 清空，root 被摘下来了：挂回去，只刷数据。
    dv.container.appendChild(previous.root);
    previous.mounted();
    await previous.refreshData();
    return;
}
if (previous) previous.destroy();

const prefs = loadPrefs();
const state = {
    tasks: [],
    byId: new Map(),
    selectedId: "",
    inline: null,
    scroll: { grid: null, tray: 0, rail: 0, main: 0 },
    drag: null,
    loading: true,
    error: "",
    lastSync: "",
    undo: [],
    toastTimer: 0,
    nowTimer: 0,
    firstPaint: true,
    quick: null,
    width: 0,
    tier: "xl",
    settingsOpen: false
};

const root = document.createElement("div");
root.className = "pos-schedule";
root.setAttribute("data-mode", prefs.view);
root.setAttribute("tabindex", "-1");
// shell 每次重绘整体替换；toasts 常驻，不然一条「撤销」提示会被下一次刷新抹掉
const shell = document.createElement("div");
shell.className = "ps-shell";
const toastHost = document.createElement("div");
toastHost.className = "ps-toasts";
toastHost.setAttribute("aria-live", "polite");
const settingsLayer = document.createElement("div");
settingsLayer.className = "ps-settings-layer";
settingsLayer.hidden = true;
// peek 浮层：右栏删除后详情挂在选中块旁（Outlook peek），不占中间宽度
const peekLayer = document.createElement("div");
peekLayer.className = "ps-peek-layer";
peekLayer.hidden = true;
root.append(shell, toastHost, settingsLayer, peekLayer);
dv.container.appendChild(root);

// ===== 数据 =====
async function refreshData() {
    try {
        const tasks = await taskService.loadAllTasks();
        state.tasks = tasks;
        state.byId = new Map(tasks.map(task => [task.task_id, task]));
        if (state.selectedId && !state.byId.has(state.selectedId)) state.selectedId = "";
        state.error = "";
        state.lastSync = new Intl.DateTimeFormat("zh-CN", {
            hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
        }).format(new Date());
    } catch (error) {
        state.error = String(error?.message ?? error);
    }
    state.loading = false;
    render();
}

function courseOptions() {
    // NJU学习 的课程下拉：优先用课程同步插件暴露的列表，没有就从真实任务里收集，
    // 绝不编造课程名。
    const fromPlugin = Array.isArray(window.personalOsCourses?.list)
        ? window.personalOsCourses.list.filter(Boolean)
        : [];
    const fromTasks = [...new Set(state.tasks.map(task => task.course).filter(Boolean))];
    return [...new Set([...fromPlugin, ...fromTasks])].sort((a, b) => a.localeCompare(b, "zh-CN"));
}
function categoryNamesOf(moduleId) {
    const module = moduleById.get(moduleId);
    if (!module) return [];
    return module.isTemporary ? courseOptions() : module.subcategories;
}
function categoryLabelOf(moduleId) {
    return moduleById.get(moduleId)?.isTemporary ? "课程" : "分类";
}

function matchesFilters(task) {
    if (!prefs.showCompleted && task.completed) return false;
    const query = prefs.query.trim().toLowerCase();
    if (query) {
        const haystack = [task.title, task.module, task.course, goalTitleOf(task, state.byId)]
            .join(" ").toLowerCase();
        if (!haystack.includes(query)) return false;
    }
    return true;
}
function visibleTasks() { return state.tasks.filter(matchesFilters); }

function currentDays() {
    if (prefs.view === "day") return [prefs.anchor];
    if (prefs.view === "week" || prefs.view === "workweek") {
        const work = prefs.view === "workweek";
        const span = work ? workSpan() : weekSpan();
        // 周视图改为以锚点日居中的滚动窗口（用户要求：今天居中列，左昨天右明天）；
        // 窄栏减列时同样居中取 span 天。workweek 为不可达死分支，保留周一起步。
        const first = work ? startOfWeek(prefs.anchor) : shiftDays(prefs.anchor, -Math.floor(span / 2));
        const days = Array.from({ length: span }, (_, i) => shiftDays(first, i));
        if (work) return days;
        return prefs.showWeekend ? days : days.filter(day => !isWeekend(day));
    }
    if (prefs.view === "agenda") return Array.from({ length: 14 }, (_, i) => shiftDays(prefs.anchor, i));
    const first = startOfMonth(prefs.anchor);
    const gridStart = startOfWeek(first);
    return Array.from({ length: 42 }, (_, i) => shiftDays(gridStart, i));
}
function rangeText() {
    const days = currentDays();
    if (prefs.view === "day") return `${longDate(prefs.anchor)} · 周${dowOf(prefs.anchor)}`;
    if (prefs.view === "week" || prefs.view === "workweek") {
        if (!days.length) return `${longDate(prefs.anchor)} · 周${dowOf(prefs.anchor)}`;
        const monday = days[0];
        const sunday = days[days.length - 1];
        const sameMonth = monday.slice(0, 7) === sunday.slice(0, 7);
        const label = sameMonth
            ? `${fromKey(monday).getFullYear()} 年 ${fromKey(monday).getMonth() + 1} 月 ${fromKey(monday).getDate()} – ${fromKey(sunday).getDate()} 日`
            : `${shortDate(monday)} – ${shortDate(sunday)}`;
        if (prefs.view === "workweek") return workSpan() === 5 ? `${label} · 工作周` : `${label} · 窄栏 ${days.length} 天`;
        const base = weekSpan() === 7 ? label : `${label} · 窄栏 ${days.length} 天`;
        return prefs.anchor === todayKey() ? `${base} · 今天居中` : base;
    }
    if (prefs.view === "month") {
        const date = fromKey(prefs.anchor);
        return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`;
    }
    return `${shortDate(prefs.anchor)} 起 · 未来 14 天`;
}
function tasksOn(day, list = visibleTasks()) {
    return list.filter(task => task.date === day);
}
function timedOn(day, list = visibleTasks()) {
    return tasksOn(day, list).filter(isTimed).map(task => ({
        task, start: startOf(task), end: Math.max(startOf(task) + 5, endOf(task))
    }));
}
function untimedOn(day, list = visibleTasks()) {
    return tasksOn(day, list).filter(task => !isTimed(task));
}

// 重叠排布：同一簇里贪心分列，簇内列数决定宽度（Outlook 的并排做法）
function layoutDay(items) {
    const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end
        || String(a.task.title).localeCompare(String(b.task.title), "zh-CN"));
    const clusters = [];
    let cluster = null, clusterEnd = -1;
    for (const item of sorted) {
        if (!cluster || item.start >= clusterEnd) {
            cluster = { items: [], columns: [] };
            clusters.push(cluster);
            clusterEnd = item.end;
        } else {
            clusterEnd = Math.max(clusterEnd, item.end);
        }
        let column = 0;
        while (cluster.columns[column] !== undefined && cluster.columns[column] > item.start) column++;
        cluster.columns[column] = item.end;
        item.column = column;
        cluster.items.push(item);
    }
    for (const group of clusters) {
        for (const item of group.items) item.columns = group.columns.length;
    }
    return sorted;
}

// ===== 写入（乐观更新 + 失败回滚 + 撤销） =====
function snapshot(task) {
    return {
        task_id: task.task_id, title: task.title, date: task.date,
        module_id: task.module_id, module: task.module, course: task.course,
        goal_id: task.goal_id, priority: task.priority, completed: task.completed,
        series_id: task.series_id, schedule_type: task.schedule_type,
        // start/end 必须显式带上：task-service 的 metadata 是合并写入，
        // 撤销时若只是「没有这个键」，之前排上的钟点会留在文件里删不掉。
        // 空串是 task-service 约定的删除信号。
        metadata: { ...task.metadata, start: task.metadata?.start ?? "", end: task.metadata?.end ?? "" }
    };
}
function applyLocal(taskId, changes) {
    const task = state.byId.get(taskId);
    if (!task) return null;
    const next = { ...task, ...changes, metadata: { ...task.metadata, ...(changes.metadata ?? {}) } };
    // 空串是 task-service 约定的删除信号，本地也要跟着删，别留个空键
    for (const [key, value] of Object.entries(changes.metadata ?? {})) {
        if (value === "") delete next.metadata[key];
    }
    Object.assign(task, next);
    state.byId.set(taskId, task);
    const index = state.tasks.findIndex(item => item.task_id === taskId);
    if (index >= 0) state.tasks[index] = task;
    return task;
}
// 撤销只回退「这一步真正改过的字段」。整份快照回滚会把后面几步的改动一起抹掉：
// 先改分类再改优先级，点分类那条提示条的撤销，优先级不该跟着变回去。
function revertOf(backup, changes) {
    const patch = {};
    for (const key of Object.keys(changes)) {
        if (key === "metadata") {
            const meta = {};
            for (const metaKey of Object.keys(changes.metadata ?? {})) {
                meta[metaKey] = backup.metadata?.[metaKey] ?? "";
            }
            patch.metadata = meta;
        } else {
            patch[key] = backup[key];
        }
    }
    return patch;
}
async function commit(taskId, changes, undoLabel, opts = {}) {
    const before = state.byId.get(taskId);
    if (!before) return;
    const backup = snapshot(before);
    const revert = revertOf(backup, changes);
    applyLocal(taskId, changes);
    render();
    try {
        await taskService.update(taskId, changes);
        if (undoLabel) pushUndo(undoLabel, async () => {
            applyLocal(taskId, revert);
            render();
            await taskService.update(taskId, revert);
            await refreshData();
        }, opts.silent);
        await refreshData();
    } catch (error) {
        applyLocal(taskId, backup);
        render();
        toast(`保存失败：${error?.message ?? error}`, { tone: "danger" });
    }
}
async function createTask(input, undoLabel = "新建任务") {
    const optimistic = {
        ...input, task_id: input.task_id || taskService.generateTaskId(),
        completed: false, metadata: { ...(input.metadata ?? {}) }
    };
    state.tasks.push(optimistic);
    state.byId.set(optimistic.task_id, optimistic);
    state.selectedId = optimistic.task_id;
    render();
    try {
        const [created] = await taskService.batchCreate([input]);
        state.tasks = state.tasks.filter(task => task.task_id !== optimistic.task_id);
        state.byId.delete(optimistic.task_id);
        if (created) {
            state.selectedId = created.task_id;
            pushUndo(undoLabel, async () => {
                await taskService.delete(created.task_id);
                if (state.selectedId === created.task_id) state.selectedId = "";
                await refreshData();
            });
        }
        await refreshData();
        return created;
    } catch (error) {
        state.tasks = state.tasks.filter(task => task.task_id !== optimistic.task_id);
        state.byId.delete(optimistic.task_id);
        state.selectedId = "";
        render();
        toast(`新建失败：${error?.message ?? error}`, { tone: "danger" });
        return null;
    }
}
async function deleteTask(taskId) {
    const task = state.byId.get(taskId);
    if (!task) return;
    const backup = snapshot(task);
    state.tasks = state.tasks.filter(item => item.task_id !== taskId);
    state.byId.delete(taskId);
    if (state.selectedId === taskId) state.selectedId = "";
    render();
    try {
        await taskService.delete(taskId);
        pushUndo(`删除「${backup.title}」`, async () => {
            await taskService.batchCreate([backup]);
            state.selectedId = backup.task_id;
            await refreshData();
        });
        await refreshData();
    } catch (error) {
        state.tasks.push(task);
        state.byId.set(taskId, task);
        render();
        toast(`删除失败：${error?.message ?? error}`, { tone: "danger" });
    }
}
function pushUndo(label, run, silent = false) {
    const entry = { label, run, spent: false };
    state.undo.push(entry);
    if (state.undo.length > 20) state.undo.shift();
    // 每条提示条绑定自己那一步：屏幕上同时挂着两三条时，
    // 点旧的那条必须撤销旧的那一步，而不是栈顶最新的一步。
    // silent：调时长这类高频操作不弹提示条（用户嫌吵），仍可用 Ctrl+Z 撤销。
    if (!silent) toast(label, { action: "撤销", onAction: () => undoEntry(entry) });
}
async function undoEntry(entry) {
    if (!entry || entry.spent) { toast("这一步已经撤销过了"); return; }
    const index = state.undo.lastIndexOf(entry);
    if (index < 0) { toast("没有可撤销的操作"); return; }
    state.undo.splice(index, 1);
    entry.spent = true;
    try {
        await entry.run();
        toast(`已撤销：${entry.label}`, { tone: "ok" });
    } catch (error) {
        entry.spent = false;
        state.undo.push(entry);
        toast(`撤销失败：${error?.message ?? error}`, { tone: "danger" });
    }
}
async function popUndo() {
    const entry = state.undo[state.undo.length - 1];
    if (!entry) { toast("没有可撤销的操作"); return; }
    await undoEntry(entry);
}

// ===== 提示条 =====
function toast(message, options = {}) {
    const host = root.querySelector(".ps-toasts");
    if (!host) return;
    const node = document.createElement("div");
    node.className = `ps-toast${options.tone ? ` is-${options.tone}` : ""}`;
    node.innerHTML = `<span class="ps-toast-text">${escapeHtml(message)}</span>` +
        (options.action
            ? `<button type="button" class="ps-toast-act">${escapeHtml(options.action)}</button>`
            : "") +
        `<button type="button" class="ps-toast-x" aria-label="关闭">${ic("x")}</button>`;
    host.appendChild(node);
    hydrateIcons(node);
    const close = () => {
        node.classList.add("is-out");
        window.setTimeout(() => node.remove(), 220);
    };
    node.querySelector(".ps-toast-x").addEventListener("click", close);
    node.querySelector(".ps-toast-act")?.addEventListener("click", () => {
        close();
        options.onAction?.();
    });
    let timer = window.setTimeout(close, options.action ? 8000 : 4200);
    node.addEventListener("pointerenter", () => window.clearTimeout(timer));
    node.addEventListener("pointerleave", () => { timer = window.setTimeout(close, 2600); });
    while (host.children.length > 3) host.firstElementChild.remove();
}

// ===== 渲染 =====
// 高度按「代码块起点 → 滚动视口底部」实测，而不是猜 100vh 减多少：
// 实时预览和阅读模式的页头高度不一样，猜的话状态栏会被顶到屏幕外。
function fitHeight() {
    const scroller = dv.container.closest(".cm-scroller, .markdown-preview-view");
    if (!scroller) return;
    const top = dv.container.getBoundingClientRect().top;
    const bottom = scroller.getBoundingClientRect().bottom;
    const available = bottom - top - 10;
    if (available > 200) root.style.height = `${clamp(Math.round(available), 460, 1600)}px`;
}
let resizeTimer = 0;
// 我们自己写 scrollTop 的时刻；用来把「重绘恢复滚动」和「用户滚动」分开
let scrollGuard = 0;
// Dataview 重挂 root 的时刻：那几帧 scrollTop 被浏览器重置成 0，不能当用户滚动采信
let remountGuard = 0;
function onResize() {
    closeMenu(); // 菜单是 fixed 的，窗口一变尺寸它就指错地方
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(fitHeight, 120);
}
window.addEventListener("resize", onResize);

// 面板宽度 ≠ 窗口宽度：Obsidian 侧栏、分屏都会把这块挤窄，
// 而 @media 只看窗口，窄栏里顶栏的「新建」会被裁掉。
// 所以按容器自己的实测宽度分档，写进 data-size 供 CSS 用。
function tierOf(width) {
    if (width >= 1180) return "xl";
    if (width >= 980) return "lg";
    if (width >= 760) return "md";
    if (width >= 480) return "sm";
    return "xs";
}
function applySize() {
    const rect = root.getBoundingClientRect();
    const width = Math.round(root.clientWidth || rect.width || 0);
    if (!width) return false;
    const before = weekSpan();
    const prevTier = state.tier;
    state.width = width;
    const tier = tierOf(width);
    state.tier = tier;
    root.setAttribute("data-size", tier);
    // 高度也分档：矮窗口里左轨要收紧，否则「时间格设置」会被挤到滚动区外
    root.setAttribute("data-h", rect.height && rect.height < 800 ? "compact" : "full");
    // 同一档位里宽度继续变窄也会改变可见天数，那时同样要重绘
    return prevTier !== tier || before !== weekSpan();
}
// 左轨放不下就逐级降档：compact 收间距，tight 再收迷你月历和控件高度。
// 只在真的溢出时降，宽屏高窗口保持原样。
function fitRail() {
    const rail = root.querySelector(".ps-rail");
    if (!rail) return;
    for (const level of ["compact", "tight"]) {
        if (root.getAttribute("data-h") === level) continue;
        if (rail.scrollHeight - rail.clientHeight <= 2) return;
        root.setAttribute("data-h", level);
    }
}
// 窄栏里一周 7 列每列只剩 50px，什么都读不出来；
// 跟 Outlook 一样按可用宽度减列，翻页步长也跟着变。
function weekSpan() {
    if (state.tier === "sm") return 3;
    if (state.tier === "xs") return state.width >= 400 ? 3 : state.width >= 300 ? 2 : 1;
    return 7;
}
// 工作周满档是周一到周五五列；窄栏同样减列，但起点仍是周一。
function workSpan() {
    if (state.tier === "sm") return 3;
    if (state.tier === "xs") return state.width >= 400 ? 3 : state.width >= 300 ? 2 : 1;
    return 5;
}
let sizeObserver = null;
let sizeFrame = 0;
let lastObserved = { w: 0, h: 0 };
if (typeof ResizeObserver === "function") {
    sizeObserver = new ResizeObserver(entries => {
        const box = entries[entries.length - 1]?.contentRect;
        if (!box) return;
        const w = Math.round(box.width), h = Math.round(box.height);
        // fitHeight 自己会改 root 高度，若不比对就会自激循环。
        if (w === lastObserved.w && h === lastObserved.h) return;
        lastObserved = { w, h };
        if (sizeFrame) return;
        sizeFrame = requestAnimationFrame(() => {
            sizeFrame = 0;
            fitHeight();
            const changed = applySize();
            if (changed && !state.drag) { closeMenu(); render(); }
            else { fitRail(); if (!state.drag) paintPeek(); } // 同档 resize 不重绘，但浮层几何要跟着锚点重算
        });
    });
    sizeObserver.observe(root);
}

function render() {
    if (state.drag) return; // 拖拽进行中不重绘，松手后再刷
    const scroll = captureScroll();
    applySize();
    root.setAttribute("data-mode", prefs.view);
    shell.innerHTML = [
        renderBar(),
        `<div class="ps-body">`,
        renderRail(),
        `<main class="ps-main">${state.loading ? renderLoading() : state.error ? renderError() : renderMain()}</main>`,
        `</div>`,
        renderStatus()
    ].join("");
    hydrateIcons(root);
    dateKit.attach(root);
    fitHeight();
    fitRail();
    restoreScroll(scroll);
    if (state.quick) focusQuick();
    paintNow();
    paintSettings();
    paintPeek();
    if (state.firstPaint) {
        // 只有真正的时间格/月视图滚动容器出现了才算首绘完成；
        // 载入态那一帧没有容器，若在这里就把标记清掉，开屏会停在 00:00。
        const grid = root.querySelector(".ps-scroll");
        const month = root.querySelector(".ps-month-scroll");
        if (grid) {
            state.firstPaint = false;
            landOnNow(grid);
        } else if (month) {
            state.firstPaint = false;
            state.scroll.main = month.scrollTop;
        }
    }
}
// Outlook 开屏就把「现在」放在可视区偏上，而不是从 00:00 让人自己往下找。
// Dataview 首帧容器可能还没排版（scrollHeight=0），这时写 scrollTop 会被钳回 0，
// 所以用 rAF 重试到真的落位；也不能把失败的 0 记进 state.scroll，否则永远停在午夜。
function nowScrollTarget(grid) {
    const now = new Date();
    const minutes = now.getHours() * 60 + now.getMinutes();
    const showsToday = currentDays().includes(todayKey());
    // 视图里没有今天（例如周六看「工作周」）时，Outlook 直接把工作时段的起点放在顶部，
    // 而不是把某个钟点摆在视口三分之一处、上面还留着一截凌晨空白。
    if (!showsToday) return Math.round(clamp(prefs.workStart * prefs.hourHeight - 10, 0, Math.max(0, grid.scrollHeight - grid.clientHeight)));
    const target = (minutes / 60) * prefs.hourHeight - grid.clientHeight / 3;
    return Math.round(clamp(target, 0, Math.max(0, grid.scrollHeight - grid.clientHeight)));
}
function landOnNow(grid, attempt = 0) {
    if (!grid.isConnected) return;
    const target = nowScrollTarget(grid);
    scrollGuard = performance.now();
    grid.scrollTop = target;
    if (Math.abs(grid.scrollTop - target) <= 2 || attempt >= 15) {
        state.scroll.grid = grid.scrollTop;
        return;
    }
    requestAnimationFrame(() => landOnNow(grid, attempt + 1));
}
function scrollToNow() {
    if (!currentDays().includes(todayKey())) {
        prefs.anchor = todayKey();
        savePrefs(prefs);
        render();
    }
    const grid = root.querySelector(".ps-scroll");
    if (!grid) { toast("这个视图没有时间格，切到日/周视图再看", { tone: "warn" }); return; }
    landOnNow(grid);
}
function captureScroll() {
    const grid = root.querySelector(".ps-scroll");
    // Dataview 刷新时会把 root 从文档里摘下来，那时 scrollTop 恒读 0。
    // 直接读进来会把「记忆位置」污染成午夜，重挂回去就跳回 00:00 了。
    // 刚挂回来的那几帧更危险：布局已经有效、scrollTop 却被浏览器重置成 0，
    // 光看 scrollHeight 分辨不出来，所以 remount 后 400ms 内一律只信记忆值。
    const fresh = performance.now() - remountGuard < 400;
    const laidOut = grid && root.isConnected && grid.scrollHeight > grid.clientHeight + 1 && !fresh;
    return {
        grid: laidOut ? grid.scrollTop : state.scroll.grid,
        tray: fresh ? state.scroll.tray : (root.querySelector(".ps-tray-list")?.scrollTop ?? state.scroll.tray),
        rail: fresh ? state.scroll.rail : (root.querySelector(".ps-rail")?.scrollTop ?? state.scroll.rail),
        main: fresh ? state.scroll.main : (root.querySelector(".ps-month-scroll")?.scrollTop ?? state.scroll.main)
    };
}
// 写 scrollTop 时容器可能还没排版，会被钳成 0；重试到真的落位才记进记忆，
// 否则「记忆位置」会被这个假的 0 覆盖，下一次重绘就永远停在午夜。
function applyGridScroll(grid, value, attempt = 0) {
    if (!grid.isConnected) return;
    scrollGuard = performance.now();
    grid.scrollTop = value;
    if (Math.abs(grid.scrollTop - value) <= 2 || attempt >= 15) {
        state.scroll.grid = grid.scrollTop;
        return;
    }
    requestAnimationFrame(() => applyGridScroll(grid, value, attempt + 1));
}
function restoreScroll(scroll) {
    scrollGuard = performance.now();
    const grid = root.querySelector(".ps-scroll");
    if (grid) {
        const value = scroll.grid ?? Math.max(0, prefs.workStart * prefs.hourHeight - 24);
        applyGridScroll(grid, value);
    }
    const tray = root.querySelector(".ps-tray-list");
    if (tray) tray.scrollTop = scroll.tray ?? 0;
    const rail = root.querySelector(".ps-rail");
    if (rail) rail.scrollTop = scroll.rail ?? 0;
    const month = root.querySelector(".ps-month-scroll");
    if (month) month.scrollTop = scroll.main ?? 0;
}

function renderBar() {
    const views = VIEW_META;
    return `
    <header class="ps-bar">
      <div class="ps-bar-left">
        <div class="ps-nav">
          <button type="button" class="ps-icon-btn" data-nav="prev" title="上一段（←）" aria-label="上一段">${ic("chevron-left")}</button>
          <button type="button" class="ps-today-btn" data-nav="today" title="回到今天（T）">今天</button>
          <button type="button" class="ps-icon-btn" data-nav="next" title="下一段（→）" aria-label="下一段">${ic("chevron-right")}</button>
        </div>
        <h2 class="ps-range">${escapeHtml(rangeText())}</h2>
        <button type="button" class="ps-icon-btn" data-now-jump title="滚到现在（当前时间线）" aria-label="滚到现在">${ic("clock")}</button>
      </div>
      <div class="ps-bar-right">
        <div class="ps-views" role="tablist" aria-label="视图切换">
          ${views.map(view => `
            <button type="button" role="tab" class="ps-view-btn${prefs.view === view.id ? " is-on" : ""}"
                    data-view="${view.id}" aria-selected="${prefs.view === view.id}" title="${view.label}视图（${view.key}）">
              ${ic(view.icon)}<span>${view.label}</span>
            </button>`).join("")}
        </div>
        <label class="ps-search">
          ${ic("search")}
          <input type="search" data-query placeholder="搜索任务 / 课程 / 分类" value="${escapeHtml(prefs.query)}" aria-label="搜索任务">
          ${prefs.query ? `<button type="button" class="ps-search-clear" data-clear-query aria-label="清空搜索">${ic("x")}</button>` : ""}
        </label>
        <button type="button" class="ps-primary-btn" data-new title="新建任务（N）">${ic("plus")}<span>新建</span></button>
      </div>
    </header>`;
}

function renderRail() {
    const days = currentDays();
    const inRange = new Set(days);

    // 目标（kind:: goal）是方向不是待办，不进待安排托盘（用户要求）；其余视图照常显示
    const overdue = state.tasks.filter(task => !isGoal(task) && isOverdue(task) && matchesFilters(task))
        .sort((a, b) => a.date.localeCompare(b.date));
    // 托盘只摆还要做的事：已完成不进待安排（否则全库几百条历史已完成会灌爆左栏）；
    // 已完成的可见性由时间格/全天 chip/月/议程的 is-done 淡色删除线承担（showCompleted 开关）
    const outside = state.tasks.filter(task => !task.completed && !isGoal(task) && !isTimed(task)
        && !inRange.has(task.date) && matchesFilters(task) && !isOverdue(task))
        .sort((a, b) => a.date.localeCompare(b.date));

    return `
    <aside class="ps-rail">
      <section class="ps-rail-block ps-tray">
        <h3 class="ps-rail-title">${ic("inbox")}<span>待安排</span><small>拖到时间格上</small></h3>
        <div class="ps-tray-list">
          ${overdue.length ? `
            <div class="ps-tray-group is-overdue">
              <span class="ps-tray-label">${ic("alarm-clock")}逾期 ${overdue.length}</span>
              ${overdue.map(task => trayItem(task, "overdue")).join("")}
            </div>` : ""}
          ${outside.length ? `
            <div class="ps-tray-group">
              <span class="ps-tray-label">${ic("calendar-days")}视图外未排期 ${outside.length}</span>
              ${outside.map(task => trayItem(task, "outside")).join("")}
            </div>` : ""}
          ${!overdue.length && !outside.length ? `
            <div class="ps-tray-empty">${ic("circle-check")}<p>没有待安排的任务</p><small>逾期和视图外的未排期任务会出现在这里</small></div>` : ""}
        </div>
      </section>

      <div class="ps-rail-foot">
        <button type="button" class="ps-gear-btn${state.settingsOpen ? " is-on" : ""}" data-settings-toggle
                aria-expanded="${state.settingsOpen}" title="排期助手与时间格设置">${ic("settings-2")}<span>设置</span></button>
      </div>
    </aside>`;
}

// 排期助手与时间格设置收进齿轮浮层：左栏只留待安排，垂直空间全给任务列表。
function renderSettings() {
    return `
      <section class="ps-rail-block ps-settings">
        <h3 class="ps-rail-title">${ic("settings-2")}<span>时间格设置</span>
          <span class="ps-title-acts">
            <button type="button" class="ps-mini-btn" data-reset-prefs title="恢复默认视图设置">${ic("rotate-ccw")}<span>重置</span></button>
            <button type="button" class="ps-mini-btn" data-export title="导出当前范围为 .ics，可导入 Outlook / 系统日历">${ic("download")}<span>.ics</span></button>
          </span>
        </h3>
        <div class="ps-ctrl ps-ctrl-inline">
          <label for="ps-hour-h">每小时</label>
          <input id="ps-hour-h" type="range" min="34" max="120" step="2" value="${prefs.hourHeight}" data-pref="hourHeight">
          <output>${prefs.hourHeight}px</output>
        </div>
        <div class="ps-ctrl ps-ctrl-trio">
          <div>
            <label for="ps-work-start">时段起</label>
            <select id="ps-work-start" data-pref="workStart">
              ${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${prefs.workStart === h ? " selected" : ""}>${pad2(h)}:00</option>`).join("")}
            </select>
          </div>
          <div>
            <label for="ps-work-end">止</label>
            <select id="ps-work-end" data-pref="workEnd">
              ${Array.from({ length: 24 }, (_, i) => i + 1).map(h => `<option value="${h}"${prefs.workEnd === h ? " selected" : ""}>${pad2(h % 24)}:00${h === 24 ? "（次日）" : ""}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="ps-switches">
          <button type="button" class="ps-switch${prefs.showWeekend ? " is-on" : ""}${prefs.view === "workweek" ? " is-disabled" : ""}"
                  data-toggle="showWeekend" aria-pressed="${prefs.showWeekend}"
                  ${prefs.view === "workweek" ? `aria-disabled="true" title="工作周只含周一到周五，这个开关对它不起作用"` : ""}>
            <i></i><span>显示周末</span>
          </button>
          <button type="button" class="ps-switch${prefs.showCompleted ? " is-on" : ""}" data-toggle="showCompleted" aria-pressed="${prefs.showCompleted}">
            <i></i><span>显示已完成</span>
          </button>
        </div>
      </section>`;
}

// 齿轮浮层挂在 root 下的绝对定位层里：左栏自身可滚动，挂左栏里会被裁掉；
// 也不用 fixed——Obsidian 的 .workspace-leaf 带 contain:strict，会把 fixed 的包含块劫持成 leaf。
// 坐标一律相对 root 换算，浮层整体落在 root 盒内，root 的 overflow:hidden 裁不到它。
function paintSettings() {
    if (!state.settingsOpen) { settingsLayer.hidden = true; settingsLayer.innerHTML = ""; return; }
    const rail = root.querySelector(".ps-rail");
    const gear = root.querySelector("[data-settings-toggle]");
    if (!rail || !gear) { settingsLayer.hidden = true; settingsLayer.innerHTML = ""; return; }
    const rr = rail.getBoundingClientRect(), gr = gear.getBoundingClientRect();
    const rootR = root.getBoundingClientRect();
    const bar = root.querySelector(".ps-bar");
    const topLimit = bar ? bar.getBoundingClientRect().bottom : rootR.top + 56;
    settingsLayer.hidden = false;
    settingsLayer.innerHTML = `
      <div class="ps-settings-pop" data-settings-pop
           style="left:${Math.round(rr.left - rootR.left + 7)}px;width:${Math.round(rr.width - 14)}px;bottom:${Math.round(rootR.bottom - gr.top + 8)}px;max-height:${Math.max(220, Math.round(gr.top - topLimit - 8))}px">
        ${renderAssistant()}
        ${renderSettings()}
      </div>`;
    hydrateIcons(settingsLayer);
}

// peek 浮层定位：坐标相对 root 换算（与齿轮同因：leaf 的 contain:strict 会劫持 fixed 的包含块）。
// 优先放锚点右侧，放不下翻左侧；竖直钳在顶栏下沿与状态栏上沿之间；不占中间任何宽度。
function paintPeek() {
    const task = state.byId.get(state.selectedId);
    if (!task) { peekLayer.hidden = true; peekLayer.innerHTML = ""; return; }
    const rootR = root.getBoundingClientRect();
    if (!rootR.width) { peekLayer.hidden = true; return; }
    const bar = root.querySelector(".ps-bar");
    const status = root.querySelector(".ps-status");
    const topLimit = (bar ? bar.getBoundingClientRect().bottom : rootR.top) - rootR.top + 8;
    const botLimit = (status ? status.getBoundingClientRect().top : rootR.bottom) - rootR.top - 8;
    const W = Math.min(320, Math.max(240, rootR.width - 24), rootR.width - 16);
    const gridAnchor = root.querySelector(`[data-event="${task.task_id}"]`);
    const trayAnchor = root.querySelector(`[data-tray="${task.task_id}"]`);
    // 浮层贴用户点的那一面：托盘点的贴托盘行，格子里点的贴块/chip
    const anchor = (state.peekPreferTray && trayAnchor) ? trayAnchor : (gridAnchor || trayAnchor);
    let left, top;
    if (anchor) {
        const ar = anchor.getBoundingClientRect();
        left = ar.right - rootR.left + 10;
        if (left + W > rootR.width - 8) left = ar.left - rootR.left - W - 10;
        left = Math.max(8, Math.min(left, rootR.width - W - 8));
        top = ar.top - rootR.top - 10;
    } else {
        left = rootR.width - W - 12;
        top = topLimit + 4;
    }
    peekLayer.hidden = false;
    peekLayer.innerHTML = `<div class="ps-peek" data-peek style="left:${Math.round(left)}px;width:${Math.round(W)}px;max-height:${Math.max(220, Math.round(botLimit - topLimit))}px">${renderInspector()}</div>`;
    hydrateIcons(peekLayer);
    const h = peekLayer.firstElementChild.getBoundingClientRect().height;
    top = Math.max(topLimit, Math.min(top, botLimit - h));
    peekLayer.firstElementChild.style.top = `${Math.round(top)}px`;
    // 后台刷新（任务文件变化/同步）会重建 peek：把正在输入的内联框连同草稿恢复，别打断用户打字
    const keep = state.inline;
    if (keep && !peekLayer.hidden) {
        state.inline = null;
        openInline(keep.kind);
        const w = peekLayer.querySelector(".ps-inline-wrap");
        if (w && keep.values) {
            const ins = [...w.querySelectorAll("input")];
            keep.values.forEach((v, i) => {
                if (ins[i]) { ins[i].value = v; ins[i].dispatchEvent(new Event("input", { bubbles: true })); }
            });
            ins[Math.min(keep.focus ?? 0, ins.length - 1)]?.focus();
        }
    }
}

// 七十二节：划横线处就地直改——点标题/日期/时间换成输入框，回车或失焦提交（带可撤销提示条），
// Esc 还原不收起浮层；原「快速改时间」面板整块移除，复制/删除/挪时间等能力都在右键菜单里。
function openInline(kind) {
    const task = state.byId.get(state.selectedId);
    const btn = peekLayer.querySelector(`[data-inline="${kind}"]`);
    if (!task || !btn || peekLayer.hidden) return;
    const start = startOf(task), end = endOf(task);
    state.inline = { kind, values: null, focus: 0 };
    const wrap = document.createElement("span");
    wrap.className = "ps-inline-wrap";
    const draft = () => {
        if (!state.inline || state.inline.kind !== kind) return;
        const ins = [...wrap.querySelectorAll("input")];
        state.inline.values = ins.map(i => i.value);
        const fi = ins.indexOf(document.activeElement);
        if (fi >= 0) state.inline.focus = fi;
    };
    const mkInput = (type, value, label) => {
        const input = document.createElement("input");
        input.type = type;
        input.value = value;
        input.className = "ps-inline-input";
        input.setAttribute("aria-label", label);
        return input;
    };
    let done = false;
    const cancel = () => {
        if (done) return;
        done = true;
        state.inline = null;
        paintPeek();
        root.focus({ preventScroll: true });
    };
    const apply = async (changes, label, followAnchor) => {
        if (done) return;
        done = true;
        state.inline = null;
        await commit(task.task_id, changes, label);
        if (followAnchor && changes.date) { prefs.anchor = changes.date; savePrefs(prefs); render(); }
    };
    const bindKeys = (input, submit) => {
        input.addEventListener("keydown", ev => {
            if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); }
            else if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); submit(); }
        });
    };
    if (kind === "title") {
        const input = mkInput("text", task.title, "标题");
        const submit = () => {
            const value = input.value.trim();
            if (!value || value === task.title) return cancel();
            apply({ title: value }, `标题改为「${value}」`);
        };
        bindKeys(input, submit);
        input.addEventListener("blur", submit);
        input.addEventListener("input", draft);
        input.addEventListener("focus", draft);
        wrap.appendChild(input);
        btn.replaceWith(wrap);
        input.focus();
        input.select();
        return;
    }
    if (kind === "date") {
        const input = mkInput("date", task.date, "日期");
        const submit = () => {
            const value = input.value;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value === task.date) return cancel();
            apply({ date: value }, `「${task.title}」改期到 ${shortDate(value)}`, true);
        };
        bindKeys(input, submit);
        input.addEventListener("blur", submit);
        input.addEventListener("input", draft);
        input.addEventListener("focus", draft);
        wrap.appendChild(input);
        btn.replaceWith(wrap);
        input.focus();
        return;
    }
    // 时间：开始/结束一对＋实时时长；未排期任务点开默认 09:00–10:00（原「安排到 09:00」的入口）
    const sInput = mkInput("time", start === null ? "09:00" : hhmm(start), "开始时间");
    const dash = document.createElement("span");
    dash.className = "ps-inline-dash";
    dash.textContent = "–";
    const eInput = mkInput("time", start === null ? "10:00" : hhmm(end), "结束时间");
    const dur = document.createElement("span");
    dur.className = "ps-inline-dur";
    const paintDur = () => {
        const s = minutesOf(sInput.value), e = minutesOf(eInput.value);
        dur.textContent = s !== null && e !== null && e > s ? durationLabel(e - s) : "";
    };
    const submit = () => {
        const s = minutesOf(sInput.value), e = minutesOf(eInput.value);
        if (s === null || e === null) return cancel();
        if (e <= s) { toast("结束时间要晚于开始时间", { tone: "danger" }); return cancel(); }
        if (start !== null && s === start && e === end) return cancel();
        apply({ metadata: { start: hhmm(s), end: hhmm(e) } },
            start === null ? `安排「${task.title}」到 ${rangeLabel(s, e)}` : `调整「${task.title}」为 ${rangeLabel(s, e)}`);
    };
    bindKeys(sInput, submit);
    bindKeys(eInput, submit);
    sInput.addEventListener("input", paintDur);
    eInput.addEventListener("input", paintDur);
    sInput.addEventListener("input", draft);
    eInput.addEventListener("input", draft);
    sInput.addEventListener("focus", draft);
    eInput.addEventListener("focus", draft);
    wrap.addEventListener("focusout", ev => { if (!wrap.contains(ev.relatedTarget)) submit(); });
    wrap.append(sInput, dash, eInput, dur);
    btn.replaceWith(wrap);
    paintDur();
    sInput.focus();
}

function trayItem(task, tone) {
    const module = moduleOf(task);
    const hue = hueOf(module.id);
    return `
    <button type="button" class="ps-tray-item${tone === "overdue" ? " is-overdue" : ""}${state.selectedId === task.task_id ? " is-selected" : ""}"
            data-tray="${escapeHtml(task.task_id)}" style="--ps-hue:${hue.base};--ps-hue-deep:${hue.deep}"
            title="拖到时间格上排期；单击查看详情">
      <span class="ps-tray-grip">${ic("grip-vertical")}</span>
      <span class="ps-tray-body">
        <strong>${escapeHtml(task.title)}${isGoal(task) ? `<em class="ps-goal-tag">（目标）</em>` : ""}</strong>
        <small>${escapeHtml(shortDate(task.date))} · 周${dowOf(task.date)} · ${escapeHtml(module.name)}${task.course ? ` · ${escapeHtml(task.course)}` : ""}</small>
      </span>
      <span class="ps-tray-prio ps-prio-${String(task.priority).toLowerCase()}">${escapeHtml(task.priority)}</span>
    </button>`;
}

// 排期助手：把某一天还没排时间的任务，按优先级顺序真正写进时间格。
// 这是用户主动触发的动作，不是凭空造数据 —— 不点它，任务就还是「全天」。
function assistantTargets() {
    const day = prefs.assistDay || prefs.anchor;
    return untimedOn(day, visibleTasks())
        .filter(task => !task.completed)
        .sort((a, b) => String(a.priority).localeCompare(String(b.priority))
            || String(a.title).localeCompare(String(b.title), "zh-CN"));
}
function renderAssistant() {
    const day = prefs.assistDay || prefs.anchor;
    const targets = assistantTargets();
    const per = prefs.assistLength;
    const from = prefs.assistStart * 60;
    const finish = from + targets.length * per;
    const overflow = finish > 1440;
    return `
    <section class="ps-rail-block ps-assist">
      <h3 class="ps-rail-title">${ic("alarm-clock")}<span>排期助手</span><small>写入真实时间</small></h3>
      <div class="ps-ctrl ps-ctrl-trio ps-assist-grid">
        <div class="ps-assist-day">
          <label for="ps-assist-day">哪一天</label>
          <select id="ps-assist-day" data-assist="day">
            ${[0, 1, 2, 3, 4, 5, 6].map(offset => {
                const key = shiftDays(todayKey(), offset);
                const count = untimedOn(key, visibleTasks()).filter(task => !task.completed).length;
                return `<option value="${key}"${day === key ? " selected" : ""}>${offset === 0 ? "今天" : offset === 1 ? "明天" : offset === 2 ? "后天" : `周${dowOf(key)}`} ${fromKey(key).getDate()}日·${count}项</option>`;
            }).join("")}
            ${[0, 1, 2, 3, 4, 5, 6].some(offset => shiftDays(todayKey(), offset) === day) ? "" : `<option value="${day}" selected>${fromKey(day).getDate()}日·${targets.length}项</option>`}
          </select>
        </div>
        <div>
          <label for="ps-assist-start">从</label>
          <select id="ps-assist-start" data-assist="start">
            ${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${prefs.assistStart === h ? " selected" : ""}>${pad2(h)}:00</option>`).join("")}
          </select>
        </div>
        <div>
          <label for="ps-assist-len">每项</label>
          <select id="ps-assist-len" data-assist="length">
            ${[30, 45, 60, 90, 120].map(minutes => `<option value="${minutes}"${per === minutes ? " selected" : ""}>${durationLabel(minutes)}</option>`).join("")}
          </select>
        </div>
      </div>
      <p class="ps-assist-preview">${targets.length
          ? `将把 <b>${targets.length}</b> 项排成 ${hhmm(from)} – ${hhmm(Math.min(1439, finish))}${overflow ? "（超出当天，会截到 23:59）" : ""}`
          : `这一天没有待排期的未完成任务`}</p>
      <button type="button" class="ps-wide-btn is-accent" data-assist-run ${targets.length ? "" : "disabled"}>
        ${ic("calendar-clock")}<span>排入时间格</span>
      </button>
    </section>`;
}

async function runAssistant() {
    const targets = assistantTargets();
    if (!targets.length) { toast("这一天没有待排期的任务", { tone: "warn" }); return; }
    const per = prefs.assistLength;
    let cursor = prefs.assistStart * 60;
    const plan = [];
    for (const task of targets) {
        const start = clamp(cursor, 0, 1439 - 5);
        const end = clamp(start + per, start + 5, 1439);
        plan.push({ task, before: snapshot(task), start, end });
        cursor = end;
        if (cursor >= 1439) break;
    }
    for (const item of plan) {
        applyLocal(item.task.task_id, { metadata: { start: hhmm(item.start), end: hhmm(item.end) } });
    }
    prefs.anchor = prefs.assistDay || prefs.anchor;
    savePrefs(prefs);
    state.firstPaint = true;
    render();
    try {
        for (const item of plan) {
            await taskService.update(item.task.task_id, {
                metadata: { start: hhmm(item.start), end: hhmm(item.end) }
            });
        }
        pushUndo(`排期 ${plan.length} 项到 ${shortDate(prefs.assistDay || prefs.anchor)}`, async () => {
            for (const item of plan) {
                applyLocal(item.task.task_id, item.before);
                await taskService.update(item.task.task_id, item.before);
            }
            await refreshData();
        });
        await refreshData();
    } catch (error) {
        for (const item of plan) applyLocal(item.task.task_id, item.before);
        render();
        toast(`排期失败：${error?.message ?? error}`, { tone: "danger" });
    }
}

function renderLoading() {
    return `<div class="ps-state"><span class="ps-spinner"></span><p>正在读取任务…</p></div>`;
}
function renderError() {
    return `<div class="ps-state is-error">${ic("info")}<p>读取任务失败</p><small>${escapeHtml(state.error)}</small>
      <button type="button" class="ps-primary-btn" data-retry>${ic("rotate-ccw")}<span>重试</span></button></div>`;
}

function renderMain() {
    if (prefs.view === "month") return renderMonth();
    if (prefs.view === "agenda") return renderAgenda();
    return renderTimeGrid();
}

function renderTimeGrid() {
    const days = currentDays();
    const list = visibleTasks();
    const hourHeight = prefs.hourHeight;
    const today = todayKey();
    const hours = Array.from({ length: 24 }, (_, h) => h);
    const totalHeight = 24 * hourHeight;

    const heads = days.map(day => {
        const items = tasksOn(day, list);
        const done = items.filter(task => task.completed).length;
        return `
        <button type="button" class="ps-dayhead${day === today ? " is-today" : ""}${day === prefs.anchor ? " is-anchor" : ""}${isWeekend(day) ? " is-weekend" : ""}"
                data-jump="${day}" title="切到以 ${longDate(day)} 居中的周视图">
          <span class="ps-dow">周${dowOf(day)}</span>
          <span class="ps-dnum">${Number(day.slice(8))}</span>
          <span class="ps-dmeta">${items.length ? `${items.length} 项${done ? ` · ${done} 完成` : ""}` : "空"}</span>
        </button>`;
    }).join("");

    const allday = days.map(day => {
        const items = untimedOn(day, list);
        return `
        <div class="ps-alldaycell${day === today ? " is-today" : ""}" data-allday="${day}">
          ${items.map(task => alldayChip(task)).join("")}
          ${items.length === 0 ? `<span class="ps-allday-hint">双击格子排期</span>` : ""}
        </div>`;
    }).join("");

    const columns = days.map(day => {
        const laid = layoutDay(timedOn(day, list));
        const blocks = laid.map(item => eventBlock(item, hourHeight)).join("");
        const conflicts = countConflicts(laid);
        return `
        <div class="ps-col${day === today ? " is-today" : ""}${isWeekend(day) ? " is-weekend" : ""}${day === prefs.anchor ? " is-anchor" : ""}"
             data-date="${day}" style="--ps-hour:${hourHeight}px;--ps-height:${totalHeight}px;--ps-work-top:${prefs.workStart * hourHeight}px;--ps-work-h:${(prefs.workEnd - prefs.workStart) * hourHeight}px">
          <div class="ps-workband" aria-hidden="true"></div>
          <div class="ps-events">${blocks}</div>
          ${state.quick && state.quick.date === day ? quickBlock(hourHeight) : ""}
          ${conflicts ? `<span class="ps-conflict" title="有 ${conflicts} 组时间重叠">${ic("layers")}${conflicts}</span>` : ""}
          ${day === today ? `<div class="ps-nowline" data-now><i></i><b></b></div>` : ""}
        </div>`;
    }).join("");

    return `
    <div class="ps-gridwrap" style="--ps-days:${days.length};--ps-hour:${hourHeight}px;--ps-height:${totalHeight}px">
      <div class="ps-scroll">
        <div class="ps-headrow">
          <div class="ps-gutterhead"><span>GMT+8</span><small>30 分钟一格</small></div>
          ${heads}
        </div>
        <div class="ps-alldayrow">
          <div class="ps-gutterlabel"><strong>全天</strong><small>未排期</small></div>
          ${allday}
        </div>
        <div class="ps-grid">
          <div class="ps-hours">
            ${hours.map(h => `<span class="ps-hourlabel${h >= prefs.workStart && h < prefs.workEnd ? " is-work" : ""}" style="top:${h * hourHeight}px">${pad2(h)}:00</span>`).join("")}
          </div>
          ${columns}
        </div>
      </div>
      <div class="ps-grid-hint">${ic("move")}<span>拖动任务块改时间 · 拖底边改时长 · 空白处按住拖选新建 · 右键任务块出完整菜单</span></div>
    </div>`;
}

function countConflicts(laid) {
    let count = 0;
    for (const item of laid) if (item.columns > 1 && item.column === 0) count++;
    return count;
}

function alldayChip(task) {
    const module = moduleOf(task);
    const hue = hueOf(module.id);
    return `
    <button type="button" class="ps-allday-chip${task.completed ? " is-done" : ""}${isGoal(task) ? " is-goal" : ""}${state.selectedId === task.task_id ? " is-selected" : ""}"
            data-event="${escapeHtml(task.task_id)}" data-allday-chip="1"
            style="--ps-hue:${hue.base};--ps-hue-deep:${hue.deep};--ps-hue-soft:${hue.soft}"
            title="${escapeHtml(task.title)} · ${escapeHtml(module.name)} · 未排期，拖到下方时间格即可安排">
      <i class="ps-chip-bar"></i>
      <span class="ps-chip-title">${escapeHtml(task.title)}</span>
      ${isGoal(task) ? `<em class="ps-goal-tag">（目标）</em>` : ""}
      ${isDaily(task) ? ic("repeat", "ps-mini-ic") : ""}
    </button>`;
}

function eventBlock(item, hourHeight) {
    const { task, start, end, column, columns } = item;
    const module = moduleOf(task);
    const hue = hueOf(module.id);
    const top = (start / 60) * hourHeight;
    const height = Math.max(20, ((end - start) / 60) * hourHeight);
    const width = 100 / columns;
    const left = column * width;
    const compact = height < 40;
    const tiny = height < 26;
    const goal = goalTitleOf(task, state.byId);
    return `
    <div class="ps-event ps-prio-${String(task.priority || "none").toLowerCase()}${task.completed ? " is-done" : ""}${isGoal(task) ? " is-goal" : ""}${isDaily(task) ? " is-daily" : ""}${compact ? " is-compact" : ""}${tiny ? " is-tiny" : ""}${state.selectedId === task.task_id ? " is-selected" : ""}${isOverdue(task) ? " is-overdue" : ""}"
         data-event="${escapeHtml(task.task_id)}" data-start="${start}" data-end="${end}"
         role="button" tabindex="0"
         title="${escapeHtml(task.title)} · ${rangeLabel(start, end)} · ${escapeHtml(module.name)}"
         aria-label="${escapeHtml(task.title)}，${rangeLabel(start, end)}，${escapeHtml(module.name)}"
         style="--ps-hue:${hue.base};--ps-hue-deep:${hue.deep};--ps-hue-soft:${hue.soft};top:${top}px;height:${height}px;left:calc(${left}% + 2px);width:calc(${width}% - 4px)">
      <span class="ps-event-bar"></span>
      <span class="ps-event-main">
        <strong class="ps-event-title">${escapeHtml(task.title)}${isGoal(task) ? `<em class="ps-goal-tag">（目标）</em>` : ""}</strong>
        ${tiny || compact ? "" : `<span class="ps-event-meta">${escapeHtml(module.name)}${task.course ? ` · ${escapeHtml(task.course)}` : ""}${goal ? ` · 🎯 ${escapeHtml(goal)}` : ""}</span>`}
      </span>
      ${task.completed ? `<span class="ps-event-side">${ic("circle-check", "ps-done-ic")}</span>` : ""}
      <span class="ps-resize" data-resize="1" title="拖动改结束时间"></span>
    </div>`;
}

function renderMonth() {
    const days = currentDays();
    const list = visibleTasks();
    const month = prefs.anchor.slice(0, 7);
    const today = todayKey();
    const cells = days.map(day => {
        const items = tasksOn(day, list).sort((a, b) => (startOf(a) ?? 1e9) - (startOf(b) ?? 1e9));
        const shown = items.slice(0, 3);
        const rest = items.length - shown.length;
        return `
        <div class="ps-mcell${day.slice(0, 7) === month ? "" : " is-out"}${day === today ? " is-today" : ""}${isWeekend(day) ? " is-weekend" : ""}"
             data-mcell="${day}">
          <button type="button" class="ps-mnum" data-jump="${day}" title="切到 ${longDate(day)} 的日视图">${Number(day.slice(8))}</button>
          <div class="ps-mevents">
            ${shown.map(task => {
                const module = moduleOf(task);
                const hue = hueOf(module.id);
                const start = startOf(task);
                return `<button type="button" class="ps-mchip${task.completed ? " is-done" : ""}${isGoal(task) ? " is-goal" : ""}${state.selectedId === task.task_id ? " is-selected" : ""}"
                          data-event="${escapeHtml(task.task_id)}" style="--ps-hue:${hue.base};--ps-hue-deep:${hue.deep};--ps-hue-soft:${hue.soft}"
                          title="${escapeHtml(task.title)} · ${start === null ? "未排期" : rangeLabel(start, endOf(task))}">
                          <i class="ps-dot"></i>${start === null ? "" : `<b>${hhmm(start)}</b>`}<span>${escapeHtml(task.title)}</span>
                        </button>`;
            }).join("")}
            ${rest > 0 ? `<button type="button" class="ps-mmore" data-jump="${day}">还有 ${rest} 项</button>` : ""}
          </div>
        </div>`;
    }).join("");
    return `
    <div class="ps-month">
      <div class="ps-mdow">${["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map(day => `<span>${day}</span>`).join("")}</div>
      <div class="ps-month-scroll"><div class="ps-mgrid">${cells}</div></div>
      <div class="ps-grid-hint">${ic("move")}<span>把任务 chip 拖到别的日子即可改期 · 双击空白处新建 · 点日期数字进日视图</span></div>
    </div>`;
}

function renderAgenda() {
    const days = currentDays();
    const list = visibleTasks();
    const today = todayKey();
    const groups = days.map(day => ({ day, items: tasksOn(day, list) })).filter(group => group.items.length);
    if (!groups.length) {
        return `<div class="ps-state">${ic("calendar-days")}<p>这 14 天没有符合条件的任务</p>
          <small>换个日期，或清除筛选 / 打开「显示已完成」</small>
          <button type="button" class="ps-primary-btn" data-new>${ic("plus")}<span>新建任务</span></button></div>`;
    }
    return `
    <div class="ps-agenda">
      <div class="ps-agenda-scroll">
        ${groups.map(group => {
            const timed = group.items.filter(isTimed).sort((a, b) => startOf(a) - startOf(b));
            const untimed = group.items.filter(task => !isTimed(task));
            const ordered = [...timed, ...untimed];
            const load = timed.reduce((sum, task) => sum + (endOf(task) - startOf(task)), 0);
            return `
            <section class="ps-agenda-day${group.day === today ? " is-today" : ""}">
              <header class="ps-agenda-head">
                <button type="button" class="ps-agenda-date" data-jump="${group.day}">
                  <strong>${shortDate(group.day)}</strong><span>周${dowOf(group.day)}</span>
                  ${group.day === today ? `<em>今天</em>` : ""}
                </button>
                <span class="ps-agenda-meta">${group.items.length} 项${load ? ` · 已排 ${durationLabel(load)}` : ""}${group.items.some(isOverdue) ? ` · <b class="ps-overdue-text">含逾期</b>` : ""}</span>
              </header>
              <div class="ps-agenda-rows">
                ${ordered.map(task => agendaRow(task)).join("")}
              </div>
            </section>`;
        }).join("")}
      </div>
      <div class="ps-grid-hint">${ic("info")}<span>议程按「几点到几点」顺序列出未来 14 天 · 点一行看详情 · 勾选框直接完成</span></div>
    </div>`;
}

function agendaRow(task) {
    const module = moduleOf(task);
    const hue = hueOf(module.id);
    const start = startOf(task);
    const end = endOf(task);
    const goal = goalTitleOf(task, state.byId);
    return `
    <div class="ps-agenda-row${task.completed ? " is-done" : ""}${state.selectedId === task.task_id ? " is-selected" : ""}${isOverdue(task) ? " is-overdue" : ""}"
         data-event="${escapeHtml(task.task_id)}" style="--ps-hue:${hue.base};--ps-hue-deep:${hue.deep};--ps-hue-soft:${hue.soft}"
         role="button" tabindex="0">
      <button type="button" class="ps-check${task.completed ? " is-on" : ""}" data-complete="${escapeHtml(task.task_id)}"
              aria-label="${task.completed ? "取消完成" : "标记完成"}" title="${task.completed ? "取消完成" : "标记完成"}">${ic("check")}</button>
      <span class="ps-agenda-time">${start === null ? `<em>全天</em>` : `<b>${hhmm(start)}</b><i>${hhmm(end)}</i>`}</span>
      <span class="ps-agenda-body">
        <strong>${escapeHtml(task.title)}${isGoal(task) ? `<em class="ps-goal-tag">（目标）</em>` : ""}${isDaily(task) ? ic("repeat", "ps-mini-ic") : ""}</strong>
        <small>${escapeHtml(module.name)}${task.course ? ` · ${escapeHtml(task.course)}` : ""}${goal ? ` · 🎯 ${escapeHtml(goal)}` : ""}${start === null ? "" : ` · ${durationLabel(end - start)}`}</small>
      </span>
      <span class="ps-agenda-prio ps-prio-${String(task.priority).toLowerCase()}">${escapeHtml(task.priority)}</span>
    </div>`;
}

function renderInspector() {
    const task = state.byId.get(state.selectedId);
    if (!task) return "";
    const module = moduleOf(task);
    const hue = hueOf(module.id);
    const start = startOf(task);
    const end = endOf(task);
    const goal = goalTitleOf(task, state.byId);
    const conflicts = start === null ? [] : state.tasks.filter(other =>
        other.task_id !== task.task_id && other.date === task.date && isTimed(other)
        && startOf(other) < end && endOf(other) > start);
    return `
    <aside class="ps-inspector" style="--ps-hue:${hue.base};--ps-hue-deep:${hue.deep};--ps-hue-soft:${hue.soft}">
      <header class="ps-inspector-head">
        <span class="ps-inspector-kicker">${ic("calendar-clock")}任务详情</span>
        <button type="button" class="ps-icon-btn" data-close-inspector aria-label="关闭详情">${ic("x")}</button>
      </header>
      <div class="ps-inspector-scroll">
        <h3 class="ps-inspector-title"><button type="button" class="ps-inline-edit" data-inline="title" title="点击直接改标题">${escapeHtml(task.title)}</button>${isGoal(task) ? `<em class="ps-goal-tag">（目标）</em>` : ""}</h3>
        <div class="ps-inspector-tags">
          <span class="ps-tag" style="--ps-hue:${hue.base}"><i class="ps-dot"></i>${escapeHtml(module.name)}</span>
          <span class="ps-tag ps-prio-${String(task.priority).toLowerCase()}">${escapeHtml(task.priority)}</span>
          ${task.course ? `<span class="ps-tag is-plain">${escapeHtml(task.course)}</span>` : ""}
          ${isDaily(task) ? `<span class="ps-tag is-plain">${ic("repeat")}每日</span>` : ""}
          ${task.completed ? `<span class="ps-tag is-done">${ic("circle-check")}已完成</span>` : ""}
          ${isOverdue(task) ? `<span class="ps-tag is-overdue">${ic("alarm-clock")}逾期</span>` : ""}
        </div>

        <div class="ps-inspector-when">
          <div class="ps-when-row">
            <span class="ps-when-label">${ic("calendar-days")}日期</span>
            <strong><button type="button" class="ps-inline-edit" data-inline="date" title="点击直接改日期">${longDate(task.date)} · 周${dowOf(task.date)}</button></strong>
          </div>
          <div class="ps-when-row">
            <span class="ps-when-label">${ic("clock")}时间</span>
            <strong><button type="button" class="ps-inline-edit" data-inline="time" title="点击直接改时间">${start === null ? "未排期（全天）· 点击设时间" : `${rangeLabel(start, end)} · ${durationLabel(end - start)}`}</button>${start === null ? "" : `<button type="button" class="ps-icon-btn ps-inline-clear" data-inline-clear title="清除时间（回到全天）" aria-label="清除时间">${ic("inbox")}</button>`}</strong>
          </div>
          ${goal ? `<div class="ps-when-row"><span class="ps-when-label">${ic("target")}目标</span><strong>${escapeHtml(goal)}</strong></div>` : ""}
          <div class="ps-when-row"><span class="ps-when-label">${ic("layers")}来源</span><code>${escapeHtml(task.path)}</code></div>
        </div>

        ${conflicts.length ? `
          <div class="ps-inspector-warn">${ic("alarm-clock")}
            <span>与 ${conflicts.length} 项时间重叠：${conflicts.slice(0, 3).map(other => escapeHtml(other.title)).join("、")}${conflicts.length > 3 ? " 等" : ""}</span>
          </div>` : ""}

        <div class="ps-inspector-actions">
          <button type="button" class="ps-wide-btn${task.completed ? " is-on" : ""}" data-complete="${escapeHtml(task.task_id)}">
            ${ic(task.completed ? "rotate-ccw" : "check")}<span>${task.completed ? "取消完成" : "标记完成"}</span>
          </button>
          <div class="ps-btn-row">
            <button type="button" class="ps-ghost-btn" data-edit="${escapeHtml(task.task_id)}">${ic("pencil")}<span>编辑更多字段…</span></button>
          </div>
        </div>
      </div>
    </aside>`;
}

function renderStatus() {
    const days = new Set(currentDays());
    const list = visibleTasks().filter(task => days.has(task.date));
    const timed = list.filter(isTimed).length;
    const open = list.filter(task => !task.completed).length;
    const overdue = state.tasks.filter(task => isOverdue(task) && matchesFilters(task)).length;
    const load = list.filter(isTimed).reduce((sum, task) => sum + (endOf(task) - startOf(task)), 0);
    const hints = Object.fromEntries(VIEW_META.map(view => [view.id, view.hint]));
    return `
    <footer class="ps-status">
      <span class="ps-status-group">
        <b>${list.length}</b> 项在视图内 · <b>${timed}</b> 已排期 · <b>${list.length - timed}</b> 未排期 · <b>${open}</b> 未完成
        ${load ? ` · 已排时长 <b>${durationLabel(load)}</b>` : ""}
      </span>
      <span class="ps-status-hint">${hints[prefs.view]}</span>
      <span class="ps-status-group is-right">
        ${overdue ? `<span class="ps-overdue-text">${ic("alarm-clock")}逾期 ${overdue}</span>` : `<span class="ps-ok-text">${ic("circle-check")}无逾期</span>`}
        <span class="ps-sync">数据更新于 ${escapeHtml(state.lastSync || "—")}</span>
        <button type="button" class="ps-link-btn" data-refresh title="重新读取任务文件">${ic("rotate-ccw")}<span>刷新</span></button>
      </span>
    </footer>`;
}

function paintNow() {
    const line = root.querySelector("[data-now]");
    const now = new Date();
    const minutes = now.getHours() * 60 + now.getMinutes();
    if (line) {
        line.style.top = `${(minutes / 60) * prefs.hourHeight}px`;
        const label = line.querySelector("b");
        if (label) label.textContent = hhmm(minutes);
    }
}

// ===== 就地新建（Outlook 的拖选即输入：先在格子里打名字，回车落盘） =====
// 存在 state 里而不是直接插 DOM，这样任何一次重绘都不会把它抹掉。
function quickBlock(hourHeight) {
    const quick = state.quick;
    const top = (quick.start / 60) * hourHeight;
    const height = Math.max(74, ((quick.end - quick.start) / 60) * hourHeight);
    return `
    <div class="ps-quick" data-quick style="top:${top}px;min-height:${height}px">
      <div class="ps-quick-time">${ic("clock")}<span class="ps-quick-range">${rangeLabel(quick.start, quick.end)}</span><span class="ps-quick-len">· ${durationLabel(quick.end - quick.start)}</span></div>
      <input type="text" class="ps-quick-input" data-quick-title value="${escapeHtml(quick.title)}"
             placeholder="任务名称，回车或点别处保存" autocomplete="off" aria-label="新任务名称">
      <div class="ps-quick-foot">
        <button type="button" class="ps-quick-save" data-quick-save title="保存（回车或点别处）">${ic("check")}<span>保存</span></button>
        <button type="button" class="ps-quick-more" data-quick-more title="打开完整编辑：模块 / 分类 / 优先级 / 目标">${ic("sliders-horizontal")}<span>更多选项</span></button>
        <button type="button" class="ps-quick-x" data-quick-cancel title="取消（Esc）" aria-label="取消新建">${ic("x")}</button>
      </div>
    </div>`;
}
async function openQuick(preset) {
    // 旧草稿还在又拖新选区/双击：先把已打好的名字落盘，别覆盖丢掉
    if (state.quick?.title.trim()) await saveQuick();
    closeMenu();
    closeModal();
    state.quick = {
        date: preset.date, start: preset.start,
        end: Math.max(preset.start + prefs.snap, preset.end), title: preset.title ?? ""
    };
    state.selectedId = "";
    render();
    focusQuick(true);
}
function focusQuick(selectAll = false) {
    const input = root.querySelector("[data-quick-title]");
    if (!input) return;
    const block = input.closest(".ps-quick");
    // 一周七列时每列只有 100px 出头，按钮文字会把边框挤破。
    // 这里量的是「这一列」的真实宽度，不是整个视图的宽度。
    if (block) {
        const wide = block.clientWidth;
        block.classList.toggle("is-tight", wide < 200);
        block.classList.toggle("is-mini", wide < 148);
        input.placeholder = wide < 200 ? "任务名称" : "任务名称，回车或点别处保存";
    }
    if (document.activeElement !== input) input.focus({ preventScroll: true });
    if (selectAll) input.select();
    // 新建的位置可能在视口之外，滚到能看见它
    const scroll = root.querySelector(".ps-scroll");
    if (block && scroll) {
        const blockRect = block.getBoundingClientRect();
        const scrollRect = scroll.getBoundingClientRect();
        scrollGuard = performance.now();
        if (blockRect.bottom > scrollRect.bottom - 8) scroll.scrollTop += blockRect.bottom - scrollRect.bottom + 24;
        else if (blockRect.top < scrollRect.top + 60) scroll.scrollTop -= scrollRect.top + 60 - blockRect.top;
        state.scroll.grid = scroll.scrollTop;
    }
}
function closeQuick() {
    if (!state.quick) return;
    state.quick = null;
    render();
    root.focus({ preventScroll: true });
}
function quickPayload() {
    const quick = state.quick;
    const moduleId = registeredModules[0]?.id ?? "temporary";
    return {
        title: quick.title.trim(), date: quick.date,
        module_id: moduleId, module: moduleById.get(moduleId)?.name ?? "NJU学习",
        course: "", goal_id: "", priority: "P1",
        metadata: { start: hhmm(quick.start), end: hhmm(quick.end) }
    };
}
async function saveQuick() {
    const quick = state.quick;
    if (!quick) return;
    const input = root.querySelector("[data-quick-title]");
    if (input) quick.title = input.value;
    if (!quick.title.trim()) {
        input?.classList.add("is-invalid");
        input?.focus({ preventScroll: true });
        toast("先给任务起个名字", { tone: "warn" });
        return;
    }
    const payload = quickPayload();
    state.quick = null;
    await createTask(payload, `新建「${payload.title}」${hhmm(quick.start)}`);
}
function moreFromQuick() {
    const quick = state.quick;
    if (!quick) return;
    const input = root.querySelector("[data-quick-title]");
    if (input) quick.title = input.value;
    const preset = { date: quick.date, start: hhmm(quick.start), end: hhmm(quick.end) };
    const title = quick.title;
    state.quick = null;
    render();
    openEditor({ preset });
    // 把已经打好的名字带进完整编辑，不用重打
    const field = modalEl?.querySelector('[data-f="title"]');
    if (field && title) { field.value = title; field.select(); }
}

// ===== 编辑弹窗（自带，不依赖工作台的 task-ui） =====
let modalEl = null;
function closeModal() {
    if (!modalEl) return;
    modalEl.remove();
    modalEl = null;
}
function openEditor(options = {}) {
    closeModal();
    const editing = Boolean(options.taskId);
    const task = editing ? state.byId.get(options.taskId) : null;
    if (editing && !task) return;
    const preset = options.preset ?? {};
    const base = task ? snapshot(task) : {
        title: "", date: preset.date || prefs.anchor, module_id: preset.module_id || registeredModules[0]?.id || "temporary",
        module: preset.module || moduleById.get(preset.module_id || registeredModules[0]?.id)?.name || "NJU学习",
        course: "", goal_id: "", priority: preset.priority || "P1", completed: false, metadata: {}
    };
    const startValue = preset.start ?? (task ? task.metadata.start ?? "" : "");
    const endValue = preset.end ?? (task ? task.metadata.end ?? "" : "");
    const goals = state.tasks.filter(item => isGoal(item) && !item.completed);

    modalEl = document.createElement("div");
    modalEl.className = "ps-modal-scrim";
    modalEl.innerHTML = `
    <div class="ps-modal" role="dialog" aria-modal="true" aria-label="${editing ? "编辑任务" : "新建任务"}">
      <header class="ps-modal-head">
        <span class="ps-modal-kicker">${ic(editing ? "pencil" : "plus")}${editing ? "编辑任务" : "新建任务"}</span>
        <button type="button" class="ps-icon-btn" data-modal-close aria-label="关闭">${ic("x")}</button>
      </header>
      <div class="ps-modal-body">
        <label class="ps-field is-wide">
          <span>任务名称</span>
          <input type="text" data-f="title" value="${escapeHtml(base.title)}" placeholder="例如：信号第五章复习" autocomplete="off">
        </label>
        <div class="ps-field-row">
          <label class="ps-field">
            <span>日期</span>
            ${dateKit.fieldMarkup({ value: base.date, className: "ps-modal-date", label: "选择日期" })}
          </label>
          <label class="ps-field">
            <span>优先级</span>
            <span class="ps-seg" data-f="priority">
              ${["P0", "P1", "P2"].map(priority => `<button type="button" class="ps-seg-btn ps-prio-${priority.toLowerCase()}${base.priority === priority ? " is-on" : ""}" data-value="${priority}">${priority}</button>`).join("")}
            </span>
          </label>
        </div>
        <div class="ps-field-row">
          <label class="ps-field">
            <span>开始时间</span>
            <input type="time" data-f="start" value="${escapeHtml(startValue)}" step="300">
          </label>
          <label class="ps-field">
            <span>结束时间</span>
            <input type="time" data-f="end" value="${escapeHtml(endValue)}" step="300">
          </label>
        </div>
        <div class="ps-modal-hint" data-time-hint>${ic("info")}<span data-time-hint-text>两个时间都留空 = 未排期，会落在「全天」栏；只填开始 = 默认 1 小时。</span></div>
        <div class="ps-durations ps-modal-durations">
          ${[30, 60, 90, 120, 180].map(minutes => `<button type="button" class="ps-dur" data-modal-dur="${minutes}">${durationLabel(minutes)}</button>`).join("")}
          <button type="button" class="ps-dur is-clear" data-modal-dur="0">清除时间</button>
        </div>
        <div class="ps-field-row">
          <label class="ps-field">
            <span>模块</span>
            <select data-f="module_id">
              ${registeredModules.map(module => `<option value="${escapeHtml(module.id)}"${base.module_id === module.id ? " selected" : ""}>${escapeHtml(module.name)}</option>`).join("")}
            </select>
          </label>
          <label class="ps-field">
            <span data-category-label>${escapeHtml(categoryLabelOf(base.module_id))}</span>
            <select data-f="course"></select>
          </label>
        </div>
        <label class="ps-field is-wide">
          <span>关联目标</span>
          <select data-f="goal_id">
            <option value="">不关联目标</option>
            ${goals.map(goal => `<option value="${escapeHtml(goal.task_id)}"${base.goal_id === goal.task_id ? " selected" : ""}>${escapeHtml(goal.title)}（${escapeHtml(shortDate(goal.date))}）</option>`).join("")}
          </select>
        </label>
        <label class="ps-field is-wide ps-check-field">
          <input type="checkbox" data-f="completed"${base.completed ? " checked" : ""}>
          <span>已完成</span>
        </label>
        <p class="ps-modal-error" data-modal-error hidden></p>
      </div>
      <footer class="ps-modal-foot">
        ${editing ? `<button type="button" class="ps-ghost-btn is-danger" data-modal-delete>${ic("trash-2")}<span>删除</span></button>` : `<span></span>`}
        <span class="ps-modal-foot-right">
          <button type="button" class="ps-ghost-btn" data-modal-close><span>取消</span></button>
          <button type="button" class="ps-primary-btn" data-modal-save>${ic("check")}<span>${editing ? "保存" : "创建"}</span></button>
        </span>
      </footer>
    </div>`;
    document.body.appendChild(modalEl);
    hydrateIcons(modalEl);
    dateKit.attach(modalEl);

    const titleInput = modalEl.querySelector('[data-f="title"]');
    const startInput = modalEl.querySelector('[data-f="start"]');
    const endInput = modalEl.querySelector('[data-f="end"]');
    const moduleSelect = modalEl.querySelector('[data-f="module_id"]');
    const courseSelect = modalEl.querySelector('[data-f="course"]');
    const errorEl = modalEl.querySelector("[data-modal-error]");
    const hintEl = modalEl.querySelector("[data-time-hint-text]");

    function fillCourses(selected) {
        const names = categoryNamesOf(moduleSelect.value);
        const label = categoryLabelOf(moduleSelect.value);
        modalEl.querySelector("[data-category-label]").textContent = label;
        courseSelect.innerHTML = `<option value="">不关联${escapeHtml(label)}</option>` +
            names.map(name => `<option value="${escapeHtml(name)}"${name === selected ? " selected" : ""}>${escapeHtml(name)}</option>`).join("");
        courseSelect.disabled = names.length === 0;
        courseSelect.value = names.includes(selected) ? selected : "";
    }
    fillCourses(base.course);

    function updateTimeHint() {
        const start = minutesOf(startInput.value);
        const end = minutesOf(endInput.value);
        if (start === null && end === null) {
            hintEl.textContent = "两个时间都留空 = 未排期，会落在「全天」栏；只填开始 = 默认 1 小时。";
            modalEl.querySelector("[data-time-hint]").classList.remove("is-warn");
            return;
        }
        if (start !== null && end !== null && end <= start) {
            hintEl.textContent = "结束时间早于开始时间，保存时会自动按开始 + 1 小时处理。";
            modalEl.querySelector("[data-time-hint]").classList.add("is-warn");
            return;
        }
        const effectiveEnd = end ?? Math.min(1439, start + 60);
        hintEl.textContent = `安排为 ${hhmm(start)} – ${hhmm(effectiveEnd)} · ${durationLabel(effectiveEnd - start)}`;
        modalEl.querySelector("[data-time-hint]").classList.remove("is-warn");
    }
    updateTimeHint();

    moduleSelect.addEventListener("change", () => {
        const module = moduleById.get(moduleSelect.value);
        fillCourses("");
        if (module) moduleSelect.dataset.moduleName = module.name;
    });
    startInput.addEventListener("change", updateTimeHint);
    endInput.addEventListener("change", updateTimeHint);
    modalEl.querySelectorAll("[data-modal-dur]").forEach(button => {
        button.addEventListener("click", () => {
            const minutes = Number(button.dataset.modalDur);
            if (minutes === 0) { startInput.value = ""; endInput.value = ""; }
            else {
                const start = minutesOf(startInput.value) ?? 9 * 60;
                startInput.value = hhmm(start);
                endInput.value = hhmm(Math.min(1439, start + minutes));
            }
            updateTimeHint();
        });
    });
    modalEl.querySelectorAll(".ps-seg-btn").forEach(button => {
        button.addEventListener("click", () => {
            modalEl.querySelectorAll(".ps-seg-btn").forEach(other => other.classList.toggle("is-on", other === button));
        });
    });
    modalEl.querySelectorAll("[data-modal-close]").forEach(button => button.addEventListener("click", closeModal));
    modalEl.addEventListener("pointerdown", event => { if (event.target === modalEl) closeModal(); });
    modalEl.querySelector("[data-modal-delete]")?.addEventListener("click", () => {
        const id = options.taskId;
        closeModal();
        deleteTask(id);
    });
    modalEl.querySelector("[data-modal-save]").addEventListener("click", save);
    modalEl.addEventListener("keydown", event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeModal(); }
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey || event.target === titleInput)) {
            event.preventDefault(); event.stopPropagation(); save();
        }
    });

    async function save() {
        const title = titleInput.value.trim();
        const dateText = modalEl.querySelector(".pos-date-text")?.value ?? base.date;
        const date = dateKit.normalizeDateText(dateText) || dateText;
        const priority = modalEl.querySelector(".ps-seg-btn.is-on")?.dataset.value ?? "P1";
        const module = moduleById.get(moduleSelect.value);
        const start = minutesOf(startInput.value);
        let end = minutesOf(endInput.value);
        const fail = message => {
            errorEl.textContent = message;
            errorEl.hidden = false;
        };
        if (!title) { fail("任务名称不能为空"); titleInput.focus(); return; }
        if (!dateKit.validKey(date)) { fail("日期无效，可以打 2026-12-26、12/26、明天"); return; }
        if (!module) { fail("请选择模块"); return; }
        if (start !== null && end !== null && end <= start) end = Math.min(1439, start + 60);
        if (start === null && end !== null) { fail("只填结束时间不行，请补上开始时间"); startInput.focus(); return; }
        errorEl.hidden = true;

        const metadata = { ...(task?.metadata ?? {}) };
        if (start === null) { delete metadata.start; delete metadata.end; }
        else {
            metadata.start = hhmm(start);
            metadata.end = hhmm(end ?? Math.min(1439, start + 60));
        }
        const payload = {
            title, date, priority,
            module_id: module.id, module: module.name,
            course: courseSelect.value || "",
            goal_id: modalEl.querySelector('[data-f="goal_id"]').value || "",
            completed: modalEl.querySelector('[data-f="completed"]').checked,
            metadata
        };
        closeModal();
        if (editing) {
            await commit(options.taskId, payload, `编辑「${title}」`);
        } else {
            const created = await createTask(payload, `新建「${title}」`);
            if (created) {
                prefs.anchor = created.date;
                savePrefs(prefs);
                render();
            }
        }
    }

    window.setTimeout(() => titleInput.focus(), 30);
    if (!editing && preset.start) updateTimeHint();
}

// ===== 拖拽 =====
function snapMinutes(value) {
    return clamp(Math.round(value / prefs.snap) * prefs.snap, 0, 1440);
}
function columnAt(clientX) {
    const columns = [...root.querySelectorAll(".ps-col")];
    for (const column of columns) {
        const rect = column.getBoundingClientRect();
        if (clientX >= rect.left && clientX <= rect.right) return column;
    }
    return null;
}
function minuteAt(column, clientY) {
    const rect = column.getBoundingClientRect();
    return ((clientY - rect.top) / prefs.hourHeight) * 60;
}
function autoScroll(clientY) {
    const scroller = root.querySelector(".ps-scroll") ?? root.querySelector(".ps-month-scroll");
    if (!scroller) return;
    const rect = scroller.getBoundingClientRect();
    if (clientY < rect.top + 56) scroller.scrollTop -= 12;
    else if (clientY > rect.bottom - 56) scroller.scrollTop += 12;
}
function dragTooltip(text, clientX, clientY) {
    let tip = document.querySelector(".ps-drag-tip");
    if (!tip) {
        tip = document.createElement("div");
        tip.className = "ps-drag-tip";
        document.body.appendChild(tip);
    }
    tip.textContent = text;
    tip.style.left = `${clientX + 14}px`;
    tip.style.top = `${clientY - 34}px`;
}
function clearDragArtifacts() {
    document.querySelector(".ps-drag-tip")?.remove();
    document.querySelector(".ps-drag-ghost")?.remove();
    root.classList.remove("is-dragging");
    document.body.classList.remove("ps-no-select");
}

function beginDrag(event, config) {
    event.preventDefault();
    event.stopPropagation();
    state.drag = { ...config, pointerId: event.pointerId, moved: false, originX: event.clientX, originY: event.clientY };
    root.classList.add("is-dragging");
    document.body.classList.add("ps-no-select");
    try { config.captureEl?.setPointerCapture(event.pointerId); } catch (error) { /* 元素可能已被替换 */ }
}

function onPointerDown(event) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const resize = event.target.closest?.("[data-resize]");
    const block = event.target.closest?.(".ps-event");
    const tray = event.target.closest?.("[data-tray]");
    const chip = event.target.closest?.("[data-allday-chip]");
    const mchip = event.target.closest?.(".ps-mchip");
    const column = event.target.closest?.(".ps-col");
    const mcell = event.target.closest?.("[data-mcell]");

    if (resize && block) {
        const task = state.byId.get(block.dataset.event);
        if (!task) return;
        beginDrag(event, {
            mode: "resize", taskId: task.task_id, el: block, captureEl: block,
            start: startOf(task), end: endOf(task), date: task.date,
            column, grabOffset: 0
        });
        return;
    }
    if (block) {
        const task = state.byId.get(block.dataset.event);
        if (!task) return;
        const rect = block.getBoundingClientRect();
        // 拖动时脱离原来的并排分列，占满整列，落点才看得准
        block.style.left = "2px";
        block.style.width = "calc(100% - 4px)";
        beginDrag(event, {
            mode: "move", taskId: task.task_id, el: block, captureEl: block,
            start: startOf(task), end: endOf(task), date: task.date, column,
            grabOffset: ((event.clientY - rect.top) / prefs.hourHeight) * 60,
            duration: endOf(task) - startOf(task)
        });
        return;
    }
    if (tray || chip || mchip) {
        const id = tray?.dataset.tray ?? chip?.dataset.event ?? mchip?.dataset.event;
        const task = state.byId.get(id);
        if (!task) return;
        const source = tray ?? chip ?? mchip;
        const ghost = source.cloneNode(true);
        ghost.className = "ps-drag-ghost";
        ghost.style.width = `${Math.max(160, source.getBoundingClientRect().width)}px`;
        document.body.appendChild(ghost);
        hydrateIcons(ghost);
        beginDrag(event, {
            mode: "assign", taskId: id, el: source, captureEl: source, ghost,
            start: startOf(task), end: endOf(task), date: task.date,
            duration: isTimed(task) ? endOf(task) - startOf(task) : 60
        });
        ghost.style.left = `${event.clientX + 12}px`;
        ghost.style.top = `${event.clientY - 18}px`;
        return;
    }
    if (column && !event.target.closest?.("button, input, select, .ps-event, .ps-quick")) {
        // 空白处按下就是在操作时间格：先收详情浮层，免得浮层盖住拖选/ghost。
        // 不走 render()——重绘会换掉 column 节点，下面 appendChild 的 sweep 就挂到离树节点上了
        if (state.selectedId) { state.selectedId = ""; peekLayer.hidden = true; peekLayer.innerHTML = ""; }
        const minute = snapMinutes(minuteAt(column, event.clientY));
        const sweep = document.createElement("div");
        sweep.className = "ps-sweep";
        sweep.style.top = `${(minute / 60) * prefs.hourHeight}px`;
        sweep.style.height = `${(prefs.snap / 60) * prefs.hourHeight}px`;
        column.appendChild(sweep);
        beginDrag(event, {
            mode: "create", column, date: column.dataset.date, anchor: minute,
            current: minute, el: sweep, captureEl: column
        });
        return;
    }
    if (mcell && !event.target.closest?.("button, .ps-mchip")) {
        // 月视图空白处按下不拖拽，留给 dblclick 新建
        return;
    }
}

function onPointerMove(event) {
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (Math.abs(event.clientX - drag.originX) + Math.abs(event.clientY - drag.originY) > 4) drag.moved = true;
    autoScroll(event.clientY);

    if (drag.mode === "move" || drag.mode === "resize") {
        const column = columnAt(event.clientX) ?? drag.column;
        if (!column) return;
        const pointerMinute = minuteAt(column, event.clientY);
        if (drag.mode === "move") {
            const duration = drag.duration;
            const start = clamp(snapMinutes(pointerMinute - drag.grabOffset), 0, 1440 - duration);
            drag.nextStart = start;
            drag.nextEnd = start + duration;
            drag.nextDate = column.dataset.date;
            drag.el.style.top = `${(start / 60) * prefs.hourHeight}px`;
            if (drag.el.closest(".ps-col") !== column) column.querySelector(".ps-events").appendChild(drag.el);
            dragTooltip(`${shortDate(drag.nextDate)} ${rangeLabel(drag.nextStart, drag.nextEnd)}`, event.clientX, event.clientY);
        } else {
            const end = clamp(snapMinutes(pointerMinute), drag.start + prefs.snap, 1440);
            drag.nextStart = drag.start;
            drag.nextEnd = end;
            drag.nextDate = drag.date;
            drag.el.style.height = `${Math.max(20, ((end - drag.start) / 60) * prefs.hourHeight)}px`;
            dragTooltip(`${rangeLabel(drag.start, end)} · ${durationLabel(end - drag.start)}`, event.clientX, event.clientY);
        }
        return;
    }
    if (drag.mode === "assign") {
        drag.ghost.style.left = `${event.clientX + 12}px`;
        drag.ghost.style.top = `${event.clientY - 18}px`;
        const column = columnAt(event.clientX);
        // 指针被源 chip 捕获时 event.target 恒等于源元素，
        // 必须按坐标命中真正的落点格子，否则月视图拖拽永远原地踏步。
        const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest?.("[data-mcell]")
            ?? event.target.closest?.("[data-mcell]");
        root.querySelectorAll(".ps-col.is-drop, .ps-mcell.is-drop").forEach(el => el.classList.remove("is-drop"));
        if (column) {
            column.classList.add("is-drop");
            const minute = clamp(snapMinutes(minuteAt(column, event.clientY)), 0, 1440 - drag.duration);
            drag.nextDate = column.dataset.date;
            drag.nextStart = minute;
            drag.nextEnd = minute + drag.duration;
            dragTooltip(`${shortDate(drag.nextDate)} ${rangeLabel(drag.nextStart, drag.nextEnd)}`, event.clientX, event.clientY);
        } else if (cell) {
            cell.classList.add("is-drop");
            drag.nextDate = cell.dataset.mcell;
            drag.nextStart = drag.start;
            drag.nextEnd = drag.end;
            dragTooltip(`改期到 ${shortDate(drag.nextDate)}${drag.start === null ? "（仍未排期）" : ""}`, event.clientX, event.clientY);
        } else {
            drag.nextDate = null;
            dragTooltip("松手取消", event.clientX, event.clientY);
        }
        return;
    }
    if (drag.mode === "create") {
        const minute = snapMinutes(minuteAt(drag.column, event.clientY));
        drag.current = minute;
        const from = Math.min(drag.anchor, minute);
        const to = Math.max(drag.anchor, minute);
        drag.el.style.top = `${(from / 60) * prefs.hourHeight}px`;
        drag.el.style.height = `${Math.max(prefs.snap, to - from) / 60 * prefs.hourHeight}px`;
        drag.el.textContent = `${hhmm(from)} – ${hhmm(Math.max(from + prefs.snap, to))}`;
        dragTooltip(`${shortDate(drag.date)} · 新建 ${hhmm(from)} – ${hhmm(Math.max(from + prefs.snap, to))}`, event.clientX, event.clientY);
    }
}

async function onPointerUp(event) {
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    state.drag = null;
    clearDragArtifacts();
    try { drag.captureEl?.releasePointerCapture(event.pointerId); } catch (error) { /* 已释放 */ }

    if (!drag.moved) {
        if (drag.mode === "create") {
            // 空白处单击 = 取消选中；新建走双击或按住拖选，跟 Outlook 一致
            drag.el?.remove();
            if (state.selectedId) { state.selectedId = ""; render(); }
            return;
        }
        if (drag.taskId) {
            state.selectedId = drag.taskId;
            state.peekPreferTray = false;
            render();
            root.focus({ preventScroll: true });
        }
        return;
    }

    if (drag.mode === "create") {
        const from = Math.min(drag.anchor, drag.current);
        const to = Math.max(drag.anchor, drag.current);
        drag.el?.remove();
        await openQuick({ date: drag.date, start: from, end: Math.max(from + 30, to) });
        return;
    }
    if (drag.mode === "move") {
        if (drag.nextDate === undefined) { render(); return; }
        const changed = drag.nextDate !== drag.date || drag.nextStart !== drag.start;
        if (!changed) { render(); return; }
        await commit(drag.taskId, {
            date: drag.nextDate,
            metadata: { start: hhmm(drag.nextStart), end: hhmm(drag.nextEnd) }
        }, `移动「${state.byId.get(drag.taskId)?.title ?? ""}」到 ${shortDate(drag.nextDate)} ${hhmm(drag.nextStart)}`);
        return;
    }
    if (drag.mode === "resize") {
        if (drag.nextEnd === undefined || drag.nextEnd === drag.end) { render(); return; }
        await commit(drag.taskId, {
            metadata: { start: hhmm(drag.start), end: hhmm(drag.nextEnd) }
        }, `调整「${state.byId.get(drag.taskId)?.title ?? ""}」时长为 ${durationLabel(drag.nextEnd - drag.start)}`, { silent: true });
        return;
    }
    if (drag.mode === "assign") {
        drag.ghost?.remove();
        if (!drag.nextDate) { render(); return; }
        const changes = { date: drag.nextDate };
        if (drag.nextStart !== null && drag.nextStart !== undefined) {
            changes.metadata = { start: hhmm(drag.nextStart), end: hhmm(drag.nextEnd) };
        }
        const task = state.byId.get(drag.taskId);
        await commit(drag.taskId, changes,
            `安排「${task?.title ?? ""}」到 ${shortDate(drag.nextDate)}${changes.metadata ? ` ${hhmm(drag.nextStart)}` : ""}`);
        state.selectedId = drag.taskId;
        state.peekPreferTray = false;
        render();
    }
}

function onPointerCancel(event) {
    if (!state.drag || event.pointerId !== state.drag.pointerId) return;
    state.drag.el?.remove();
    state.drag = null;
    clearDragArtifacts();
    render();
}

// 跨列拖动会把元素搬到别的列，指针捕获随之失效；此时若用户在视图之外
// （甚至窗口之外）松手，root 收不到 pointerup，拖拽状态就会卡住。
// 这里在 window 上兜底，保证任何一次按下都一定有对应的收尾。
function onWindowPointerUp(event) {
    if (!state.drag || event.pointerId !== state.drag.pointerId) return;
    if (root.contains(event.target)) return;
    onPointerUp(event);
}
function onWindowBlur() {
    closeMenu(); // 切到别的窗口时菜单不该留在屏幕上
    if (!state.drag) return;
    state.drag.el?.remove();
    state.drag = null;
    clearDragArtifacts();
    render();
}

// ===== 交互（全部走 root 上的事件委托，重绘不会丢监听） =====
function setView(view) {
    if (!VIEW_IDS.includes(view)) return;
    prefs.view = view;
    savePrefs(prefs);
    state.firstPaint = true;
    render();
}
function navigate(direction) {
    // 工作周翻页按整周跳（Outlook 的行为），窄栏减列时按实际列数跳，免得跳过没看过的日子
    const step = prefs.view === "day" ? 1
        : prefs.view === "week" ? weekSpan()
        : prefs.view === "workweek" ? (workSpan() === 5 ? 7 : workSpan())
        : prefs.view === "month" ? 0 : 14;
    if (prefs.view === "month") {
        const date = fromKey(prefs.anchor);
        date.setMonth(date.getMonth() + direction);
        prefs.anchor = dateKey(date);
    } else {
        prefs.anchor = shiftDays(prefs.anchor, step * direction);
    }
    savePrefs(prefs);
    render();
}
function jumpTo(day, view) {
    prefs.anchor = day;
    if (view) prefs.view = view;
    savePrefs(prefs);
    if (view === "week") state.firstPaint = true;
    render();
}

async function onClick(event) {
    const target = event.target;
    if (target.closest?.("[data-settings-toggle]")) { state.settingsOpen = !state.settingsOpen; render(); return; }
    // 点浮层以外的任何地方先收齿轮浮层，再继续处理这次点击本身
    if (state.settingsOpen && !target.closest?.("[data-settings-pop]")) { state.settingsOpen = false; render(); }
    if (target.closest?.("[data-now-jump]")) { scrollToNow(); return; }
    if (target.closest?.("[data-quick-save]")) { await saveQuick(); return; }
    if (target.closest?.("[data-quick-more]")) { moreFromQuick(); return; }
    if (target.closest?.("[data-quick-cancel]")) { closeQuick(); return; }
    const nav = target.closest?.("[data-nav]");
    if (nav) {
        if (nav.dataset.nav === "today") { prefs.anchor = todayKey(); savePrefs(prefs); state.firstPaint = true; render(); }
        else navigate(nav.dataset.nav === "prev" ? -1 : 1);
        return;
    }
    const viewButton = target.closest?.("[data-view]");
    if (viewButton && viewButton.classList.contains("ps-view-btn")) { setView(viewButton.dataset.view); return; }
    const jump = target.closest?.("[data-jump]");
    if (jump) { jumpTo(jump.dataset.jump, "week"); return; }
    if (target.closest?.("[data-clear-query]")) { prefs.query = ""; savePrefs(prefs); render(); return; }
    const toggle = target.closest?.("[data-toggle]");
    if (toggle) {
        const key = toggle.dataset.toggle;
        if (key === "showWeekend" && prefs.view === "workweek") {
            toast("工作周本来就只显示周一到周五", { tone: "warn" });
            return;
        }
        prefs[key] = !prefs[key];
        if (key === "showWeekend" && prefs.view === "week") state.firstPaint = false;
        savePrefs(prefs); render(); return;
    }
    if (target.closest?.("[data-reset-prefs]")) {
        const anchor = prefs.anchor, view = prefs.view;
        Object.assign(prefs, { ...DEFAULT_PREFS, anchor, view });
        savePrefs(prefs); state.firstPaint = true; render();
        toast("视图设置已重置", { tone: "ok" });
        return;
    }
    if (target.closest?.("[data-export]")) { exportIcs(); return; }
    if (target.closest?.("[data-assist-run]")) { await runAssistant(); return; }
    if (target.closest?.("[data-refresh]")) { await refreshData(); toast("已重新读取任务文件", { tone: "ok" }); return; }
    if (target.closest?.("[data-retry]")) { state.loading = true; render(); await refreshData(); return; }
    if (target.closest?.("[data-new]")) { openEditor({ preset: { date: prefs.anchor } }); return; }

    const complete = target.closest?.("[data-complete]");
    if (complete) {
        event.stopPropagation();
        const task = state.byId.get(complete.dataset.complete);
        if (!task) return;
        await commit(task.task_id, { completed: !task.completed }, `${task.completed ? "取消完成" : "完成"}「${task.title}」`);
        return;
    }
    const inline = target.closest?.("[data-inline]");
    if (inline) { openInline(inline.dataset.inline); return; }
    if (target.closest?.("[data-inline-clear]")) {
        const task = state.byId.get(state.selectedId);
        if (!task) return;
        await commit(task.task_id, { metadata: { start: "", end: "" } }, `清除「${task.title}」的时间`);
        return;
    }
    const edit = target.closest?.("[data-edit]");
    if (edit) { openEditor({ taskId: edit.dataset.edit }); return; }
    if (target.closest?.("[data-close-inspector]")) { state.selectedId = ""; render(); return; }

    const eventBlockEl = target.closest?.("[data-event]");
    if (eventBlockEl) {
        state.selectedId = eventBlockEl.dataset.event;
        state.peekPreferTray = false;
        render();
        root.focus({ preventScroll: true });
        return;
    }
    const trayItemEl = target.closest?.("[data-tray]");
    if (trayItemEl) {
        state.selectedId = trayItemEl.dataset.tray;
        state.peekPreferTray = true;
        render();
        root.focus({ preventScroll: true });
        return;
    }
}

async function onDblClick(event) {
    const column = event.target.closest?.(".ps-col");
    if (column && !event.target.closest?.(".ps-event, .ps-quick")) {
        const minute = snapMinutes(minuteAt(column, event.clientY));
        await openQuick({ date: column.dataset.date, start: minute, end: Math.min(1440, minute + 60) });
        return;
    }
    const cell = event.target.closest?.("[data-mcell]");
    if (cell && !event.target.closest?.(".ps-mchip")) {
        openEditor({ preset: { date: cell.dataset.mcell } });
        return;
    }
    const allday = event.target.closest?.("[data-allday]");
    if (allday && !event.target.closest?.("[data-allday-chip]")) {
        openEditor({ preset: { date: allday.dataset.allday } });
    }
}

function onInput(event) {
    const quickTitle = event.target.closest?.("[data-quick-title]");
    if (quickTitle && state.quick) {
        // 只记值，不重绘：重绘会换掉 input 节点，打字光标就没了
        state.quick.title = quickTitle.value;
        quickTitle.classList.remove("is-invalid");
        return;
    }
    const query = event.target.closest?.("[data-query]");
    if (query) {
        prefs.query = query.value;
        savePrefs(prefs);
        // 搜索时只重绘主区与统计，保留输入框焦点
        const position = query.selectionStart;
        render();
        const next = root.querySelector("[data-query]");
        if (next) { next.focus(); try { next.setSelectionRange(position, position); } catch (error) { /* search 类型支持 */ } }
        return;
    }
    const range = event.target.closest?.('[data-pref="hourHeight"]');
    if (range) {
        prefs.hourHeight = clamp(Number(range.value), 34, 120);
        savePrefs(prefs);
        const output = range.parentElement.querySelector("output");
        if (output) output.textContent = `${prefs.hourHeight}px`;
        render();
    }
}
function onChange(event) {
    const assist = event.target.closest?.("select[data-assist]");
    if (assist) {
        const key = assist.dataset.assist;
        if (key === "day") prefs.assistDay = assist.value;
        if (key === "start") prefs.assistStart = Number(assist.value);
        if (key === "length") prefs.assistLength = Number(assist.value);
        savePrefs(prefs);
        render();
        return;
    }
    const select = event.target.closest?.("select[data-pref]");
    if (select) {
        const key = select.dataset.pref;
        prefs[key] = Number(select.value);
        if (key === "workStart" && prefs.workEnd <= prefs.workStart) prefs.workEnd = prefs.workStart + 1;
        if (key === "workEnd" && prefs.workEnd <= prefs.workStart) prefs.workStart = prefs.workEnd - 1;
        savePrefs(prefs);
        state.firstPaint = true;
        render();
    }
}
function onScroll(event) {
    const target = event.target;
    // 菜单是 fixed 定位的，格子一滚它就指错地方了，直接收起。
    // 但重绘时 restoreScroll 自己会写一次 scrollTop（新元素从 0 跳到记录值），
    // 那次滚动是我们造成的，不能当成用户滚动，否则右键菜单刚开就被关掉。
    if (menuLayer && performance.now() - scrollGuard > 150 && !target.closest?.(".ps-menu")) closeMenu();
    // 重挂后的几帧浏览器会补发 scrollTop=0 的滚动事件，那不是用户滚的，别记进记忆
    if (performance.now() - remountGuard < 400) return;
    if (target.classList?.contains("ps-scroll")) state.scroll.grid = target.scrollTop;
    if (target.classList?.contains("ps-tray-list")) state.scroll.tray = target.scrollTop;
    if (target.classList?.contains("ps-rail")) state.scroll.rail = target.scrollTop;
    if (target.classList?.contains("ps-month-scroll")) state.scroll.main = target.scrollTop;
    // peek 跟着锚点走：滚动时只重定位，不整帧重绘
    if (!peekLayer.hidden) paintPeek();
}
function onKeyDown(event) {
    if (state.quick && event.target.closest?.("[data-quick-title]")) {
        if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); saveQuick(); return; }
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeQuick(); return; }
        return; // 其余按键交给输入框，别触发视图快捷键
    }
    const typing = event.target.closest?.("input, textarea, select") || event.target.isContentEditable;
    if (event.key === "Escape") {
        if (menuLayer) { closeMenu(); return; }
        if (modalEl) { closeModal(); return; }
        if (state.quick) { closeQuick(); return; }
        if (state.settingsOpen) { state.settingsOpen = false; render(); return; }
        if (state.selectedId) { state.selectedId = ""; render(); }
        return;
    }
    if (typing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault(); event.stopPropagation(); popUndo(); return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    const viewKeys = VIEW_KEYS;
    if (viewKeys[key]) { event.preventDefault(); event.stopPropagation(); setView(viewKeys[key]); return; }
    if (key === "t") { event.preventDefault(); event.stopPropagation(); prefs.anchor = todayKey(); savePrefs(prefs); state.firstPaint = true; render(); return; }
    if (key === "n") { event.preventDefault(); event.stopPropagation(); openEditor({ preset: { date: prefs.anchor } }); return; }
    if (event.key === "ArrowLeft") { event.preventDefault(); event.stopPropagation(); navigate(-1); return; }
    if (event.key === "ArrowRight") { event.preventDefault(); event.stopPropagation(); navigate(1); return; }
    const task = state.byId.get(state.selectedId);
    if (!task) return;
    if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); openEditor({ taskId: task.task_id }); return; }
    if (event.key === " ") {
        event.preventDefault(); event.stopPropagation();
        commit(task.task_id, { completed: !task.completed }, `${task.completed ? "取消完成" : "完成"}「${task.title}」`);
        return;
    }
    if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); event.stopPropagation(); deleteTask(task.task_id); }
}

root.addEventListener("click", onClick);
root.addEventListener("dblclick", onDblClick);
root.addEventListener("pointerdown", onPointerDown);
root.addEventListener("pointermove", onPointerMove);
root.addEventListener("pointerup", onPointerUp);
root.addEventListener("pointercancel", onPointerCancel);
root.addEventListener("input", onInput);
root.addEventListener("change", onChange);
root.addEventListener("scroll", onScroll, true);
root.addEventListener("keydown", onKeyDown);
// 日期轴横向滚动：触控板横滑 / Shift+滚轮 按天平移居中窗口；竖向滚轮仍滚时间格不动。
// 每 140ms 最多平移一天、累计 24px 阈值，免得触控板惯性一次滑出去好几天。
let panAccum = 0, panLast = 0;
root.addEventListener("wheel", event => {
    if (prefs.view !== "week") return;
    const horizontal = event.shiftKey
        ? (event.deltaX || event.deltaY)
        : (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : 0);
    if (!horizontal) return;
    event.preventDefault();
    panAccum += horizontal;
    const now = performance.now();
    if (now - panLast < 140 || Math.abs(panAccum) < 24) return;
    const dir = panAccum > 0 ? 1 : -1;
    panAccum = 0; panLast = now;
    prefs.anchor = shiftDays(prefs.anchor, dir);
    savePrefs(prefs);
    render();
}, { passive: false });
root.addEventListener("dragstart", event => event.preventDefault());
root.addEventListener("contextmenu", onContextMenu);

// 焦点在 root 之外（比如点了页面空白）时的全局快捷键：只在日程可见且没在别处打字时生效
function onDocumentKey(event) {
    if (!root.isConnected || !root.getBoundingClientRect().height) return;
    if (modalEl) return;
    const active = document.activeElement;
    // Esc 不受「外部输入框优先」守卫限制：焦点在笔记编辑器里时也要能收掉浮层/菜单（Outlook 行为）
    if (event.key !== "Escape" && active && active !== document.body && !root.contains(active)) {
        if (active.closest?.("input, textarea, select, [contenteditable='true']")) return;
    }
    if (root.contains(event.target)) return; // root 自己的监听已处理
    onKeyDown(event);
}
document.addEventListener("keydown", onDocumentKey);
// 就地新建时点别处＝把已打好的名字落盘（用户要求：别当误触丢草稿）；
// 名字为空无可保存＝收起；菜单/撤销条等瞬态面上的点击不打断新建。
// 放在 click 冒泡阶段，让目标自己的动作先跑完，再收输入框，避免 pointerdown 期重绘把点击目标抽走。
function onDocumentClick(event) {
    if (!state.quick || modalEl) return;
    const path = event.composedPath();
    if (path.includes(toastHost) || path.includes(menuLayer)) return;
    if (event.target.closest?.(".ps-quick")) return;
    const input = root.querySelector("[data-quick-title]");
    const title = (input?.value ?? state.quick.title).trim();
    if (title) saveQuick();
    else closeQuick();
}
document.addEventListener("click", onDocumentClick);
// peek 外点收起（Outlook）。点另一个任务表面＝换选中，不算「外点」；
// 用 composedPath 判断：root 的 click 委托可能已重绘把 target 摘离 DOM，closest 会失效
function onDocumentClickPeek(event) {
    if (!state.selectedId || peekLayer.hidden) return;
    const path = event.composedPath();
    if (path.includes(peekLayer)) return;
    // 瞬态操作面（右键菜单 / 撤销 toast / 编辑弹窗 / 格内快速新建）不算「外部」：
    // 在它们上面点击是在对选中任务继续操作，不该把详情浮层收掉
    if (path.includes(toastHost) || path.includes(menuLayer) || path.includes(modalEl)) return;
    const onSurface = path.some(n => n.classList?.contains("ps-event") || n.classList?.contains("ps-allday-chip")
        || n.classList?.contains("ps-agenda-row") || n.classList?.contains("ps-mchip") || n.classList?.contains("ps-tray-item")
        || n.classList?.contains("ps-quick"));
    if (onSurface) return;
    state.selectedId = "";
    render();
}
document.addEventListener("click", onDocumentClickPeek);
window.addEventListener("pointerup", onWindowPointerUp, true);
window.addEventListener("pointercancel", onPointerCancel, true);
window.addEventListener("blur", onWindowBlur);

// ===== 右键菜单（Outlook 那套：改期 / 时长 / 分类 / 优先级 都带子菜单） =====
// 挂在 body 上，避免被视图自己的 overflow:hidden 裁掉；层级低于编辑弹窗。
// （menuLayer / menuStack / menuHoverTimer 在文件开头声明）

function closeMenu() {
    window.clearTimeout(menuHoverTimer);
    if (!menuLayer) return;
    menuLayer.remove();
    menuLayer = null;
    menuStack = [];
    document.removeEventListener("keydown", onMenuKey, true);
}
function menuPanel(items, title) {
    const panel = document.createElement("div");
    panel.className = "ps-menu";
    panel.setAttribute("role", "menu");
    panel.innerHTML = (title ? `<div class="ps-menu-title">${escapeHtml(title)}</div>` : "") + items.map((item, index) => {
        if (item.sep) return `<div class="ps-menu-sep" role="separator"></div>`;
        return `
        <button type="button" class="ps-menu-item${item.danger ? " is-danger" : ""}${item.checked ? " is-checked" : ""}"
                role="menuitem" data-mi="${index}"${item.disabled ? " disabled aria-disabled=\"true\"" : ""}>
          <span class="ps-menu-ic">${item.icon ? ic(item.icon) : ""}</span>
          <span class="ps-menu-label">${escapeHtml(item.label)}</span>
          ${item.hint ? `<span class="ps-menu-hint">${escapeHtml(item.hint)}</span>` : ""}
          ${item.children ? `<span class="ps-menu-arrow">${ic("chevron-right")}</span>` : item.checked ? `<span class="ps-menu-check">${ic("check")}</span>` : ""}
        </button>`;
    }).join("");
    hydrateIcons(panel);
    return panel;
}
function placeMenu(panel, x, y) {
    const rect = panel.getBoundingClientRect();
    const left = clamp(x, 8, Math.max(8, window.innerWidth - rect.width - 8));
    const top = clamp(y, 8, Math.max(8, window.innerHeight - rect.height - 8));
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    panel.classList.toggle("is-flipped", left < x - 1);
}
function openMenu(x, y, items, title) {
    closeMenu();
    menuLayer = document.createElement("div");
    menuLayer.className = "ps-menu-layer";
    document.body.appendChild(menuLayer);
    const panel = menuPanel(items, title);
    menuLayer.appendChild(panel);
    menuStack = [{ panel, items, index: -1 }];
    placeMenu(panel, x, y);
    // 点击菜单以外的任何地方都收起；右键别处则先收再由新目标重开
    menuLayer.addEventListener("pointerdown", event => {
        if (!event.target.closest?.(".ps-menu")) closeMenu();
    });
    menuLayer.addEventListener("contextmenu", event => { event.preventDefault(); closeMenu(); });
    panel.addEventListener("pointerover", onMenuHover);
    panel.addEventListener("click", onMenuClick);
    document.addEventListener("keydown", onMenuKey, true);
    return panel;
}
function menuLevelOf(panel) { return menuStack.findIndex(level => level.panel === panel); }
function dropMenuBelow(level) {
    while (menuStack.length > level + 1) {
        const dropped = menuStack.pop();
        dropped.panel.remove();
    }
}
function openSubmenu(level, index) {
    const entry = menuStack[level];
    const item = entry?.items[index];
    if (!item?.children) return;
    dropMenuBelow(level);
    entry.index = index;
    const button = entry.panel.querySelector(`[data-mi="${index}"]`);
    if (!button) return;
    entry.panel.querySelectorAll(".ps-menu-item.is-active").forEach(el => el.classList.remove("is-active"));
    button.classList.add("is-active");
    const panel = menuPanel(item.children, item.label);
    menuLayer.appendChild(panel);
    menuStack.push({ panel, items: item.children, index: -1 });
    const rect = button.getBoundingClientRect();
    const width = panel.getBoundingClientRect().width;
    const roomRight = window.innerWidth - rect.right;
    placeMenu(panel, roomRight >= width + 12 ? rect.right - 4 : rect.left - width + 4, rect.top - 6);
    panel.addEventListener("pointerover", onMenuHover);
    panel.addEventListener("click", onMenuClick);
}
function onMenuHover(event) {
    const button = event.target.closest?.(".ps-menu-item");
    if (!button || button.disabled) return;
    const panel = button.closest(".ps-menu");
    const level = menuLevelOf(panel);
    if (level < 0) return;
    const index = Number(button.dataset.mi);
    window.clearTimeout(menuHoverTimer);
    panel.querySelectorAll(".ps-menu-item.is-active").forEach(el => el.classList.remove("is-active"));
    button.classList.add("is-active");
    menuStack[level].index = index;
    const item = menuStack[level].items[index];
    if (item?.children) menuHoverTimer = window.setTimeout(() => openSubmenu(level, index), 110);
    else dropMenuBelow(level);
}
async function onMenuClick(event) {
    const button = event.target.closest?.(".ps-menu-item");
    if (!button || button.disabled) return;
    event.stopPropagation();
    const level = menuLevelOf(button.closest(".ps-menu"));
    if (level < 0) return;
    const index = Number(button.dataset.mi);
    const item = menuStack[level].items[index];
    if (item?.children) { openSubmenu(level, index); return; }
    closeMenu();
    if (typeof item?.run === "function") await item.run();
}
function moveMenuActive(level, delta) {
    const entry = menuStack[level];
    if (!entry) return;
    const usable = entry.items.map((item, index) => ({ item, index })).filter(row => !row.item.sep && !row.item.disabled);
    if (!usable.length) return;
    const at = usable.findIndex(row => row.index === entry.index);
    const next = usable[(at + delta + usable.length * 2) % usable.length] ?? usable[0];
    entry.index = next.index;
    entry.panel.querySelectorAll(".ps-menu-item.is-active").forEach(el => el.classList.remove("is-active"));
    const button = entry.panel.querySelector(`[data-mi="${next.index}"]`);
    button?.classList.add("is-active");
    button?.scrollIntoView({ block: "nearest" });
    dropMenuBelow(level);
}
function onMenuKey(event) {
    if (!menuLayer) return;
    const level = menuStack.length - 1;
    const entry = menuStack[level];
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeMenu(); root.focus({ preventScroll: true }); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault(); event.stopPropagation();
        moveMenuActive(level, event.key === "ArrowDown" ? 1 : -1);
        return;
    }
    if (event.key === "ArrowRight") {
        const item = entry?.items[entry.index];
        if (item?.children) { event.preventDefault(); event.stopPropagation(); openSubmenu(level, entry.index); moveMenuActive(level + 1, 1); }
        return;
    }
    if (event.key === "ArrowLeft") {
        if (menuStack.length > 1) { event.preventDefault(); event.stopPropagation(); dropMenuBelow(level - 1); }
        return;
    }
    if (event.key === "Enter" || event.key === " ") {
        const item = entry?.items[entry.index];
        if (!item || item.sep || item.disabled) return;
        event.preventDefault(); event.stopPropagation();
        if (item.children) { openSubmenu(level, entry.index); moveMenuActive(level + 1, 1); return; }
        closeMenu();
        item.run?.();
        return;
    }
    if (event.key === "Tab") { event.preventDefault(); closeMenu(); }
}

function openSource(task) {
    const file = app.vault.getAbstractFileByPath(task.path);
    if (!file) { toast("找不到来源笔记", { tone: "warn" }); return; }
    // 另开一个标签，日程本身留在原地
    app.workspace.getLeaf("tab").openFile(file);
}
function taskMenuItems(task) {
    const timed = isTimed(task);
    const start = startOf(task);
    const end = endOf(task);
    const items = [
        { label: "编辑…", icon: "pencil", hint: "Enter", run: () => openEditor({ taskId: task.task_id }) },
        {
            label: task.completed ? "取消完成" : "标记完成", icon: task.completed ? "rotate-ccw" : "circle-check", hint: "空格",
            run: () => commit(task.task_id, { completed: !task.completed }, `${task.completed ? "取消完成" : "完成"}「${task.title}」`)
        },
        { label: "在笔记中打开", icon: "file-text", run: () => openSource(task) },
        { sep: true },
        {
            label: "改到", icon: "calendar-days", children: [
                { label: `今天 · ${shortDate(todayKey())}`, icon: "locate-fixed", checked: task.date === todayKey(), run: () => redate(task, todayKey()) },
                { label: `明天 · ${shortDate(shiftDays(todayKey(), 1))}`, icon: "arrow-right", run: () => redate(task, shiftDays(todayKey(), 1)) },
                { label: `后天 · ${shortDate(shiftDays(todayKey(), 2))}`, icon: "arrow-right", run: () => redate(task, shiftDays(todayKey(), 2)) },
                { sep: true },
                { label: "前一天", icon: "chevron-left", run: () => redate(task, shiftDays(task.date, -1)) },
                { label: "后一天", icon: "chevron-right", run: () => redate(task, shiftDays(task.date, 1)) },
                { label: "下周同一天", icon: "calendar-range", run: () => redate(task, shiftDays(task.date, 7)) }
            ]
        }
    ];
    if (timed) {
        items.push({
            label: "时长", icon: "timer", hint: durationLabel(end - start), children: [30, 45, 60, 90, 120, 180].map(minutes => ({
                label: durationLabel(minutes), checked: end - start === minutes,
                run: () => commit(task.task_id, { metadata: { start: hhmm(start), end: hhmm(clamp(start + minutes, start + 5, 1440)) } },
                    `「${task.title}」时长改为 ${durationLabel(minutes)}`)
            }))
        });
        items.push({
            label: "挪时间", icon: "clock", children: [
                { label: "提前 15 分钟", icon: "chevron-left", run: () => shiftTimed(task, -15) },
                { label: "推后 15 分钟", icon: "chevron-right", run: () => shiftTimed(task, 15) },
                { label: "提前 1 小时", icon: "chevron-left", run: () => shiftTimed(task, -60) },
                { label: "推后 1 小时", icon: "chevron-right", run: () => shiftTimed(task, 60) },
                { sep: true },
                { label: "从现在开始", icon: "locate-fixed", run: () => startNow(task) }
            ]
        });
    } else {
        items.push({
            label: "排到时间格", icon: "calendar-clock", children: [9, 10, 14, 15, 19, 20].map(hour => ({
                label: `${pad2(hour)}:00 – ${pad2(hour + 1)}:00`,
                run: () => commit(task.task_id, { metadata: { start: `${pad2(hour)}:00`, end: `${pad2(hour + 1)}:00` } },
                    `安排「${task.title}」到 ${pad2(hour)}:00`)
            }))
        });
    }
    items.push({
        label: "分类", icon: "tags", hint: moduleOf(task).name, children: registeredModules.map(module => ({
            label: module.name, icon: "circle", checked: task.module_id === module.id,
            run: () => commit(task.task_id, { module_id: module.id, module: module.name, course: "" },
                `「${task.title}」归到 ${module.name}`)
        }))
    });
    items.push({
        label: "优先级", icon: "flag", hint: task.priority, children: ["P0", "P1", "P2"].map(priority => ({
            label: PRIORITY_LABEL[priority] ?? priority, icon: "flag", checked: task.priority === priority,
            run: () => commit(task.task_id, { priority }, `「${task.title}」优先级改为 ${priority}`)
        }))
    });
    items.push({ sep: true });
    items.push({ label: "复制一份", icon: "copy", run: () => duplicateOf(task) });
    if (timed) items.push({ label: "清除时间（回到全天）", icon: "calendar-x", run: () => commit(task.task_id, { metadata: { start: "", end: "" } }, `清除「${task.title}」的时间`) });
    items.push({ label: "删除", icon: "trash-2", hint: "Delete", danger: true, run: () => deleteTask(task.task_id) });
    return items;
}
function redate(task, date) {
    if (date === task.date) { toast("已经在这天了"); return; }
    prefs.anchor = date;
    savePrefs(prefs);
    return commit(task.task_id, { date }, `「${task.title}」改期到 ${shortDate(date)}`);
}
function shiftTimed(task, delta) {
    const start = startOf(task);
    const duration = endOf(task) - start;
    const next = clamp(start + delta, 0, 1440 - duration);
    return commit(task.task_id, { metadata: { start: hhmm(next), end: hhmm(next + duration) } },
        `「${task.title}」挪到 ${rangeLabel(next, next + duration)}`);
}
function startNow(task) {
    const now = new Date();
    const duration = endOf(task) - startOf(task);
    const next = clamp(snapMinutes(now.getHours() * 60 + now.getMinutes()), 0, 1440 - duration);
    prefs.anchor = todayKey();
    savePrefs(prefs);
    return commit(task.task_id, { date: todayKey(), metadata: { start: hhmm(next), end: hhmm(next + duration) } },
        `「${task.title}」从现在开始（${hhmm(next)}）`);
}
function duplicateOf(task) {
    const copy = snapshot(task);
    delete copy.task_id;
    copy.completed = false;
    copy.metadata = { ...copy.metadata };
    delete copy.metadata.task_id;
    return createTask(copy, `复制「${task.title}」`);
}
function blankMenuItems(date, minute) {
    const timed = minute !== null && minute !== undefined;
    const from = timed ? snapMinutes(minute) : null;
    const items = [
        {
            label: timed ? `在 ${hhmm(from)} 新建任务` : `在 ${shortDate(date)} 新建任务`, icon: "plus", hint: "N",
            run: () => openEditor({ preset: timed ? { date, start: hhmm(from), end: hhmm(Math.min(1440, from + 60)) } : { date } })
        },
        { label: "切到这天的周视图", icon: "calendar-range", run: () => jumpTo(date, "week") }
    ];
    if (timed) {
        items.push({
            label: "把这天未排期的排进来", icon: "calendar-clock",
            disabled: !untimedOn(date).length,
            run: () => { prefs.assistDay = date; prefs.assistStart = Math.floor(from / 60); savePrefs(prefs); return runAssistant(); }
        });
    }
    items.push({ sep: true });
    items.push({ label: "回到今天", icon: "locate-fixed", hint: "T", run: () => { prefs.anchor = todayKey(); savePrefs(prefs); state.firstPaint = true; render(); } });
    items.push({ label: "滚到现在", icon: "clock", run: () => scrollToNow() });
    items.push({ sep: true });
    items.push({ label: "显示周末", icon: "calendar-range", checked: prefs.showWeekend, disabled: prefs.view === "workweek", run: () => { prefs.showWeekend = !prefs.showWeekend; savePrefs(prefs); render(); } });
    items.push({ label: "显示已完成", icon: "circle-check", checked: prefs.showCompleted, run: () => { prefs.showCompleted = !prefs.showCompleted; savePrefs(prefs); render(); } });
    items.push({ label: "导出当前范围 .ics", icon: "download", run: () => exportIcs() });
    return items;
}
function onContextMenu(event) {
    const block = event.target.closest?.("[data-event], [data-tray]");
    if (block) {
        const id = block.dataset.event ?? block.dataset.tray;
        const task = state.byId.get(id);
        if (!task) return;
        event.preventDefault();
        state.selectedId = id;
        state.peekPreferTray = !!block.dataset.tray && !block.dataset.event;
        render();
        openMenu(event.clientX, event.clientY, taskMenuItems(task), task.title);
        return;
    }
    if (event.target.closest?.("input, select, textarea, .ps-menu")) return;
    const column = event.target.closest?.(".ps-col");
    const cell = event.target.closest?.("[data-mcell]");
    const allday = event.target.closest?.("[data-allday]");
    const day = column?.dataset.date ?? cell?.dataset.mcell ?? allday?.dataset.allday;
    if (!day) return;
    event.preventDefault();
    const minute = column ? minuteAt(column, event.clientY) : null;
    openMenu(event.clientX, event.clientY, blankMenuItems(day, minute), longDate(day));
}

// ===== .ics 导出（真的能导进 Outlook） =====
function icsEscape(value) {
    return String(value ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;")
        .replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}
function foldLine(line) {
    // RFC5545：每行不超过 75 字节，续行以空格开头
    const bytes = new TextEncoder().encode(line);
    if (bytes.length <= 75) return line;
    const chunks = [];
    let current = "";
    let length = 0;
    for (const char of line) {
        const size = new TextEncoder().encode(char).length;
        const limit = chunks.length === 0 ? 75 : 74;
        if (length + size > limit) { chunks.push(current); current = " " + char; length = 1 + size; }
        else { current += char; length += size; }
    }
    if (current) chunks.push(current);
    return chunks.join("\r\n");
}
function exportIcs() {
    const days = new Set(currentDays());
    const items = visibleTasks().filter(task => days.has(task.date));
    if (!items.length) { toast("当前范围没有可导出的任务", { tone: "warn" }); return; }
    const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
    const lines = [
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Personal OS//Schedule//CN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
        "BEGIN:VTIMEZONE", "TZID:Asia/Shanghai", "BEGIN:STANDARD", "DTSTART:19700101T000000",
        "TZOFFSETFROM:+0800", "TZOFFSETTO:+0800", "TZNAME:CST", "END:STANDARD", "END:VTIMEZONE"
    ];
    for (const task of items) {
        const start = startOf(task);
        const end = endOf(task);
        const day = task.date.replace(/-/g, "");
        const module = moduleOf(task);
        const description = [
            `模块：${module.name}`, task.course ? `分类：${task.course}` : "",
            `优先级：${task.priority}`, goalTitleOf(task, state.byId) ? `目标：${goalTitleOf(task, state.byId)}` : "",
            task.completed ? "状态：已完成" : "状态：未完成", `来源：Personal OS ${task.path}`
        ].filter(Boolean).join("\n");
        lines.push("BEGIN:VEVENT");
        lines.push(`UID:${task.task_id}@personal-os`);
        lines.push(`DTSTAMP:${stamp}`);
        if (start === null) {
            lines.push(`DTSTART;VALUE=DATE:${day}`);
            lines.push(`DTEND;VALUE=DATE:${shiftDays(task.date, 1).replace(/-/g, "")}`);
        } else {
            lines.push(`DTSTART;TZID=Asia/Shanghai:${day}T${hhmm(start).replace(":", "")}00`);
            lines.push(`DTEND;TZID=Asia/Shanghai:${day}T${hhmm(end).replace(":", "")}00`);
        }
        lines.push(foldLine(`SUMMARY:${icsEscape(task.title)}${isGoal(task) ? "（目标）" : ""}`));
        lines.push(foldLine(`DESCRIPTION:${icsEscape(description)}`));
        lines.push(foldLine(`CATEGORIES:${icsEscape(module.name)}`));
        lines.push(`STATUS:${task.completed ? "CONFIRMED" : "TENTATIVE"}`);
        lines.push(`TRANSP:${task.completed ? "TRANSPARENT" : "OPAQUE"}`);
        lines.push("END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    const blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `PersonalOS-日程-${prefs.anchor}.ics`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(`已导出 ${items.length} 项到 .ics`, { tone: "ok" });
}

// ===== 生命周期 =====
// 不用 MutationObserver 盯 document.body（那会给每次 DOM 变动都加回调，代价太大）。
// 20 秒的心跳顺手检查一下 container 还在不在文档里，不在就收摊。
const nowTimer = window.setInterval(() => {
    if (!dv.container.isConnected) { destroy(); return; }
    paintNow();
}, 20000);
function mounted() {
    // 重新挂回同一个 container：摘下来再挂回去会把 scrollTop 重置成 0，
    // 这里立刻用记忆位置补回去，并告诉 captureScroll 这几帧的 0 不可信。
    remountGuard = performance.now();
    restoreScroll({ ...state.scroll });
    paintNow();
}
function destroy() {
    window.clearInterval(nowTimer);
    window.clearTimeout(resizeTimer);
    if (sizeFrame) cancelAnimationFrame(sizeFrame);
    sizeObserver?.disconnect();
    window.removeEventListener("resize", onResize);
    window.removeEventListener("pointerup", onWindowPointerUp, true);
    window.removeEventListener("pointercancel", onPointerCancel, true);
    window.removeEventListener("blur", onWindowBlur);
    document.removeEventListener("keydown", onDocumentKey);
    document.removeEventListener("click", onDocumentClick);
    closeMenu();
    closeQuick();
    closeModal();
    clearDragArtifacts();
    if (embedActions) embedActions.style.display = embedActionsDisplay;
    root.remove();
    if (window[INSTANCE_KEY] === instance) delete window[INSTANCE_KEY];
}
const instance = { container: dv.container, root, refreshData, mounted, destroy, state, prefs };
window[INSTANCE_KEY] = instance;

await refreshData();