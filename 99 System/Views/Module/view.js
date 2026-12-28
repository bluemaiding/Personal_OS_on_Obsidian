
const ICON_DATA_PATH = "99 System/Assets/Lucide/package/icon-nodes.json";
const TASK_SERVICE_PATH = "99 System/Services/task-service.js";
const TASK_UI_PATH = "99 System/Services/task-ui.js";

async function loadLocalIconApi() {
    if (window.personalOsLocalIconApi) return window.personalOsLocalIconApi;
    try {
        const iconNodes = JSON.parse(await app.vault.adapter.read(ICON_DATA_PATH));
        const namespace = "http://www.w3.org/2000/svg";
        const api = {
            getIconIds: () => Object.keys(iconNodes),
            setIcon: (element, iconId) => {
                const nodes = iconNodes[iconId];
                if (!nodes) throw new Error(`Unknown icon: ${iconId}`);
                const svg = document.createElementNS(namespace, "svg");
                const attributes = {
                    viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
                    "stroke-width": "2", "stroke-linecap": "round",
                    "stroke-linejoin": "round", "aria-hidden": "true"
                };
                Object.entries(attributes).forEach(([key, value]) => svg.setAttribute(key, value));
                for (const [tag, values] of nodes) {
                    const child = document.createElementNS(namespace, tag);
                    Object.entries(values).forEach(([key, value]) => child.setAttribute(key, value));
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

await loadLocalIconApi();

const moduleId = String(input?.module_id ?? "").trim();
const registeredModules = Array.from(dv.pages('"99 System/Module Registry"'));
const registryModule = registeredModules.find(
    module => String(module.id ?? "") === moduleId
);

if (!moduleId || !registryModule) {
    dv.container.innerHTML = `
        <div class="research-section research-empty-state">
            模块配置不存在，请在模块中心检查此页面入口。
        </div>`;
    return;
}

const moduleInfo = {
    id: moduleId,
    name: String(registryModule.name ?? moduleId),
    icon: String(registryModule.icon ?? "◫"),
    icon_id: String(registryModule.icon_id ?? ""),
    page: String(registryModule.page ?? ""),
    enabled: registryModule.enabled !== false
};
const taskServiceFactory = new Function(
    `return ${await app.vault.adapter.read(TASK_SERVICE_PATH)}`
)();
const taskService = taskServiceFactory(app);

const GOAL_PROGRESS_PATH = "99 System/Services/goal-progress.js";
const goalKit = new Function(
    `return ${await app.vault.adapter.read(GOAL_PROGRESS_PATH)}`
)()();

const MODULE_HERO_CONFIG = Object.freeze({
    research: {
        primary: "科研", secondary: "RESEARCH",
        description: "“如何让智能体解决复杂组合优化/调度/决策问题？”",
        keywords: ["专注", "验证", "输出"]
    },
    english: {
        primary: "英语", secondary: "",
        description: "Keep learning, keep expressing, and turn English into a real working ability.",
        keywords: ["Input", "Expression", "Progress"]
    },
    learning: {
        primary: "学习", secondary: "LEARNING",
        description: "从理解到练习再到复盘，把知识真正转化为能力。",
        keywords: ["理解", "练习", "掌握"]
    },
    reading: {
        primary: "阅读", secondary: "READING",
        description: "吸收观点、记录思考，让阅读沉淀为长期认知资产。",
        keywords: ["阅读", "思考", "沉淀"]
    },
    fitness: {
        primary: "健身", secondary: "FITNESS",
        description: "保持训练与恢复节奏，让身体持续产生可见进步。",
        keywords: ["训练", "恢复", "坚持"]
    },
    skincare: {
        primary: "习惯", secondary: "SKINCARE",
        description: "建立自己的节奏，21天N个好习惯挑战。",
        keywords: ["清洁", "修护", "稳定"]
    },
    income: {
        primary: "赚钱", secondary: "INCOME",
        description: "聚焦项目、执行与成交，把行动持续转化为收入。",
        keywords: ["项目", "执行", "增长"]
    },
    finance: {
        primary: "理财", secondary: "FINANCE",
        description: "看清现金流与资产结构，让每一次财务决策更有依据。",
        keywords: ["现金流", "资产", "决策"]
    },
    temporary: {
        primary: "临时", secondary: "TEMPORARY",
        description: "快速承接暂未归类的事项，完成后及时处理与归位。",
        keywords: ["收集", "处理", "清空"]
    }
});

const moduleHeroPreset = MODULE_HERO_CONFIG[moduleId] ?? MODULE_HERO_CONFIG.temporary;
const moduleHeroConfig = {
    ...moduleHeroPreset,
    primary: moduleInfo.name,
    secondary: moduleHeroPreset.secondary || moduleId.toUpperCase()
};
// 模块页 hero 背景是纯 CSS 渐变（和工作台同一条规则），以前那套 12 个 PNG 路径的映射随图片一起删了

let allTasks = await taskService.loadAllTasks();

function meta(text, key) {
    const match = text.match(
        new RegExp(`\\[${key}::\\s*([^\\]]+)\\]`)
    );
    return match ? match[1].trim() : "";
}

// ===== GOAL DATA =====
// 目标不再是 `02 Modules/*/Goals/*.md` 那套独立文件，而是**一种任务**：
// 带 `[kind:: goal]` 的任务就是目标，它的 `[date::]` 就是终止日，
// 别的任务用现成的 `[goal_id:: 目标的 task_id]` 挂上去。只有一层，没有总/阶段/周。
const moduleNameToId = new Map(
    registeredModules
        .map(module => [String(module.name ?? "").trim(), String(module.id ?? "")])
        .filter(([name]) => name)
);

function isGoalTask(task) {
    return meta(task.text ?? String(task), "kind") === "goal";
}

let globalGoals = [];

// 字段名和工作台保持一致：goal-progress.js 靠 id/parent_id/manual_progress 算进度，
// task-ui 的目标下拉靠 module_id/type/title/status
function rebuildGlobalGoals() {
    globalGoals = allTasks.filter(isGoalTask).map(task => {
        const text = task.text ?? String(task);
        const goalModuleId = meta(text, "module_id")
            || moduleNameToId.get(meta(text, "module"))
            || "";
        return {
            id: meta(text, "task_id"),
            module_id: goalModuleId,
            module: meta(text, "module"),
            type: "goal",
            parent_id: "",
            title: cleanTask(text),
            status: task.completed ? "completed" : "active",
            start_date: "",
            end_date: meta(text, "date"),
            manual_progress: "",
            order: 0
        };
    });
    return globalGoals;
}

rebuildGlobalGoals();

function goalStatsOf(goal, tasks = allTasks) {
    return goalKit.statsFor(
        goal, globalGoals, tasks,
        task => meta(task.text, "goal_id")
    );
}

// 本模块还没完成的目标，终止日近的排前面
function openModuleGoals() {
    return globalGoals
        .filter(goal => goal.module_id === moduleId && goal.status !== "completed")
        .sort((a, b) => String(a.end_date || "9999").localeCompare(String(b.end_date || "9999")));
}

// 清单要连已完成的一起列（沉底划掉），勾一下不会凭空消失——和工作台同一口径
function moduleGoalsForList() {
    const done = globalGoals
        .filter(goal => goal.module_id === moduleId && goal.status === "completed")
        .sort((a, b) => String(b.end_date || "").localeCompare(String(a.end_date || "")));
    return [...openModuleGoals(), ...done];
}

// 目标进度 = 各目标百分比的算术平均；没有目标、或者一条任务都没挂上时返回 null，界面显示 —
function averageGoalProgress(tasks = allTasks) {
    const percents = openModuleGoals()
        .map(goal => goalStatsOf(goal, tasks))
        .filter(stats => stats.total > 0)
        .map(stats => stats.percent);
    if (!percents.length) return null;
    return Math.round(percents.reduce((sum, percent) => sum + percent, 0) / percents.length);
}

// 进行中的目标 = 挂上了任务、进度在 0 与 100 之间的目标（旧的阶段层级没了，这里换成扁平口径）
function activeGoalCount(tasks = allTasks) {
    return openModuleGoals().filter(goal => {
        const percent = goalStatsOf(goal, tasks).percent;
        return percent > 0 && percent < 100;
    }).length;
}

function isModuleTask(task) {
    return meta(task.text, "module_id") === moduleId;
}

function isoWeekKey(date = new Date()) {
    const d = new Date(Date.UTC(
        date.getFullYear(),
        date.getMonth(),
        date.getDate()
    ));

    d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));

    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);

    return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

const currentRealWeekStart = startOfWeek(new Date());

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function cleanTask(text) {
    // 通用式子，新增内联字段不用再回来加名字
    return text
        .replace(/\[[A-Za-z0-9_-]+::[^\]]*\]/g, "")
        .replace(/\s+✅\s+\d{4}-\d{2}-\d{2}\s*$/, "")
        .replace(/\s{2,}/g, " ")
        .trim();
}

function toDateKey(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function startOfWeek(date = new Date()) {
    const result = new Date(date);
    result.setHours(0, 0, 0, 0);
    const day = result.getDay() || 7;
    result.setDate(result.getDate() - day + 1);
    return result;
}

// 没做的排前面；V8 的 sort 稳定，其余保持原有的日期→优先级→标题顺序
const pendingFirst = (a, b) => Number(a.completed) - Number(b.completed);

function taskMarkup(task) {
    const priority = meta(task.text, "priority") || "P2";
    return `
        <label class="research-task ${task.completed ? "completed" : ""}" data-task-id="${escapeHtml(meta(task.text, "task_id"))}">
            <input
                type="checkbox"
                class="research-task-checkbox"
                data-path="${escapeHtml(task.path)}"
                data-line="${task.line}"
                ${task.completed ? "checked" : ""}
            >
            <span class="research-priority priority-${escapeHtml(priority.toLowerCase())}">${escapeHtml(priority)}</span>
            <span class="research-task-text">${escapeHtml(cleanTask(task.text))}</span>
            ${taskUi.taskMenuMarkup(meta(task.text, "task_id"))}
        </label>
    `;
}

const todayKey = toDateKey(new Date());
const weekdayLabels = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
let viewWeekStart = new Date(currentRealWeekStart);
let weekDates = datesForWeek(viewWeekStart);
let activeTaskDateKey = todayKey;

function datesForWeek(weekStart) {
    return Array.from({ length: 7 }, (_, index) => {
        const date = new Date(weekStart);
        date.setDate(weekStart.getDate() + index);
        return date;
    });
}

function weekDisplayLabel(dates = weekDates) {
    const first = dates[0];
    const last = dates[6];
    const weekNumber = isoWeekKey(first).split("-W")[1];
    const firstYear = first.getFullYear();
    const firstMonth = first.getMonth() + 1;
    const lastYear = last.getFullYear();
    const lastMonth = last.getMonth() + 1;
    let monthLabel;
    if (firstYear === lastYear && firstMonth === lastMonth) {
        monthLabel = `${firstYear}年${firstMonth}月`;
    } else if (firstYear === lastYear) {
        monthLabel = `${firstYear}年${firstMonth}月–${lastMonth}月`;
    } else {
        monthLabel = `${firstYear}年${firstMonth}月–${lastYear}年${lastMonth}月`;
    }
    return `${monthLabel} · W${weekNumber}`;
}

function currentModuleTasks() {
    return allTasks.filter(task => isModuleTask(task));
}

function dailyTabsMarkup() {
    const tasksForModule = currentModuleTasks();
    return weekDates.map((date, index) => {
        const dateKey = toDateKey(date);
        const tasks = tasksForModule.filter(task => meta(task.text, "date") === dateKey);
        return `
            <button
                type="button"
                class="research-day-tab ${dateKey === activeTaskDateKey ? "active" : ""} ${dateKey === todayKey ? "today" : ""} ${tasks.length ? "has-tasks" : ""}"
                data-research-date="${dateKey}"
                aria-selected="${dateKey === activeTaskDateKey}"
            >
                <span>${weekdayLabels[index]}</span>
                <strong>${date.getDate()}</strong>
                <i></i>
            </button>`;
    }).join("");
}

function dailyPanelsMarkup() {
    const tasksForModule = currentModuleTasks();
    return weekDates.map(date => {
        const dateKey = toDateKey(date);
        const tasks = tasksForModule.filter(task => meta(task.text, "date") === dateKey);
        const completed = tasks.filter(task => task.completed).length;
        const rate = tasks.length ? Math.round(completed / tasks.length * 100) : 0;
        return `
            <div
                class="research-day-panel"
                data-date="${dateKey}"
                ${dateKey === activeTaskDateKey ? "" : "hidden"}
            >
                <div class="research-day-summary">
                    <div>
                        <span>${dateKey === todayKey ? "今日完成度" : `${date.getMonth() + 1}月${date.getDate()}日完成度`}</span>
                        <strong class="research-day-rate">${rate}%</strong>
                    </div>
                    <span class="research-day-count">${completed} / ${tasks.length} 已完成</span>
                </div>
                <div class="research-progress-bar"><i style="width:${rate}%"></i></div>
                <div class="research-day-task-list">
                    ${tasks.length
                        ? [...tasks].sort(pendingFirst).map(task => taskMarkup(task)).join("")
                        : `<div class="research-empty-state">当天没有${escapeHtml(moduleInfo.name)}任务</div>`}
                </div>
            </div>`;
    }).join("");
}

// ===== 目标列表（扁平，一行一个目标）=====

function goalDateKey(value) {
    return String(value ?? "").slice(0, 10);
}

// 还剩几天：正数=还剩，负数=已逾期（今天的零点减零点，避免半天误差）
function goalDaysLeft(goal) {
    const end = goalDateKey(goal.end_date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
    const [year, month, day] = end.split("-").map(Number);
    const deadline = new Date(year, month - 1, day);
    const today = new Date();
    return Math.round(
        (deadline - new Date(today.getFullYear(), today.getMonth(), today.getDate()))
        / 86400000
    );
}

function goalDeadlineLabel(goal) {
    const days = goalDaysLeft(goal);
    if (days === null) return "没设终止日";
    if (days < 0) return `逾期 ${-days} 天`;
    if (days === 0) return "今天到期";
    if (days === 1) return "明天到期";
    return `还剩 ${days} 天`;
}

function moduleGoalRowMarkup(goal) {
    const stats = goalStatsOf(goal);
    const done = goal.status === "completed";
    const overdue = !done && (goalDaysLeft(goal) ?? 0) < 0;
    const percent = done ? 100 : stats.percent;
    return `
        <div class="module-goal-item${overdue ? " is-overdue" : ""}${done ? " is-done" : ""}" data-module-goal-item="${escapeHtml(goal.id)}">
            <button
                type="button"
                class="module-goal-check"
                data-module-goal-complete="${escapeHtml(goal.id)}"
                title="${done ? "取消完成，目标回到进行中" : "标记完成：不会删除，会划掉留在清单底部"}"
                aria-label="${done ? "取消完成目标" : "完成目标"}"
            ></button>
            <div class="module-goal-item-body">
                <strong class="module-goal-item-title">${escapeHtml(goal.title || "未命名目标")}</strong>
                <span class="module-goal-item-meta" title="${escapeHtml(goalDateKey(goal.end_date) || "未设终止日")}">
                    ${done ? "已完成" : escapeHtml(goalDeadlineLabel(goal))} ｜ ${stats.total ? `${stats.done}/${stats.total} 条任务` : "还没挂任务"}
                </span>
            </div>
            <span class="module-goal-item-percent">${percent === null ? "—" : `${percent}%`}</span>
        </div>`;
}

// 目标区内容：有目标就列扁平清单，没有就去工作台设立（Goal Center 已合并进工作台）
function moduleGoalsBodyMarkup() {
    const goals = moduleGoalsForList();
    if (!goals.length) {
        return `
            <div class="module-goal-empty">
                <div class="research-empty-state">
                    <strong>${escapeHtml(moduleInfo.name)}还没有目标</strong>
                    <span>设立一个长期目标，再把日常任务挂上去，这里会自动统计进度。</span>
                    <button type="button" class="module-goal-empty-action">在工作台设立目标</button>
                </div>
            </div>`;
    }
    return `
        <div class="module-goal-list">
            ${goals.map(moduleGoalRowMarkup).join("")}
        </div>`;
}

// 勾选完成或增删任务后只换列表内容，section 外壳保留，不必重建整页
function renderModuleGoals() {
    const body = dv.container.querySelector("[data-module-goal-body]");
    if (body) body.innerHTML = moduleGoalsBodyMarkup();
}

const taskUiFactory = new Function(
    `return ${await app.vault.adapter.read(TASK_UI_PATH)}`
)();
const taskUi = taskUiFactory({
    app,
    dv,
    taskService,
    modules: registeredModules,
    goals: globalGoals
});

// 目标只有一层，这里就是一张扁平清单；每日任务与资源/复盘区照旧
const moduleContent = `
<section class="research-section research-goal-overview">
    <div class="research-section-title">
        <span class="research-section-icon">◎</span>
        <span>目标</span>
    </div>

    <div class="module-goal-body" data-module-goal-body>
        ${moduleGoalsBodyMarkup()}
    </div>
</section>

<section class="research-section research-daily">
    <div class="research-panel-header research-daily-header">
        <div class="research-section-title">
            <span class="research-section-icon">✓</span>
            <span>每日任务</span>
        </div>
        <div class="research-daily-actions">
            <button type="button" data-module-task-action="add">＋ 添加</button>
            <button type="button" data-module-task-action="batch">批量规划</button>
            <button type="button" data-module-task-action="manage">管理</button>
            <div class="research-week-navigator">
                <button type="button" data-module-week-shift="-1" aria-label="上一周">◀</button>
                <span class="research-week-label" data-module-week-label>${escapeHtml(weekDisplayLabel())}</span>
                <button type="button" data-module-week-shift="1" aria-label="下一周">▶</button>
                <button type="button" class="research-return-current-week" data-module-current-week hidden>回到本周</button>
            </div>
        </div>
    </div>

    <div class="research-day-tabs" role="tablist" aria-label="本周${escapeHtml(moduleInfo.name)}任务日期">
        ${dailyTabsMarkup()}
    </div>

    <div class="research-day-panels">
        ${dailyPanelsMarkup()}
    </div>
</section>

<section class="research-support-grid">
    <div class="research-section research-support-card">
        <div class="research-section-title">📚 相关资源</div>
        <div class="research-compact-placeholder" data-resource-module="${escapeHtml(moduleId)}">
            <span class="research-placeholder-icon">◇</span>
            <strong>尚未关联${escapeHtml(moduleInfo.name)}资源</strong>
            <small>在资源库完成关联后，这里会自动展示对应内容</small>
        </div>
    </div>
    <div class="research-section research-support-card">
        <div class="research-section-title">✨ 复盘建议</div>
        <div class="research-compact-placeholder" data-review-module="${escapeHtml(moduleId)}">
            <span class="research-placeholder-icon">◇</span>
            <strong>本周尚未生成复盘建议</strong>
            <small>完成本周任务后，可在复盘记录中沉淀亮点、问题与建议</small>
        </div>
    </div>
</section>`;
// ===== MODULE KPI =====

// 本周完成率看的是这一周日期条里的任务（和 research-day-* 同一批），
// 之前它挂在周目标上，目标树删掉后改成按日期算
function weekTaskKeys(weekStart = currentRealWeekStart) {
    return new Set(datesForWeek(weekStart).map(toDateKey));
}

const currentWeekTaskKeys = weekTaskKeys();

function weekCompletionRate(tasks) {
    const weekTasks = tasks.filter(task =>
        isModuleTask(task) && currentWeekTaskKeys.has(meta(task.text, "date"))
    );
    if (!weekTasks.length) return 0;
    return Math.round(
        weekTasks.filter(task => task.completed).length / weekTasks.length * 100
    );
}

// KPI 卡片：首次渲染和之后每次刷新都读这一份，标签对不上就更新不到
function moduleKpiValues(tasks = allTasks) {
    const goalProgress = averageGoalProgress(tasks);
    return new Map([
        ["目标进度", goalProgress === null ? "—" : `${goalProgress}%`],
        ["本周完成率", `${weekCompletionRate(tasks)}%`],
        ["待处理任务", String(
            tasks.filter(task => isModuleTask(task) && !task.completed).length
        )],
        ["进行中的目标", String(activeGoalCount(tasks))]
    ]);
}

const initialKpis = moduleKpiValues(allTasks);

await dv.view(
    "99 System/Views/Shell",
    {
        active: moduleId,

        hero: moduleHeroConfig,

        kpis: [
            {
                label: "目标进度",
                value: initialKpis.get("目标进度")
            },
            {
                label: "本周完成率",
                value: initialKpis.get("本周完成率")
            },
            {
                label: "待处理任务",
                value: initialKpis.get("待处理任务")
            },
            {
                label: "进行中的目标",
                value: initialKpis.get("进行中的目标")
            }
        ],

        content: moduleContent
    }
);
// ===== PROGRESS REFRESH =====

// 目标树拆掉之后，就地刷新只剩两件事：每天的完成度、扁平目标清单
function progressSnapshot(tasks) {
    const moduleTasks = tasks.filter(
        task => isModuleTask(task)
    );

    const dateStats = new Map();
    for (const task of moduleTasks) {
        const date = meta(task.text, "date");
        if (!date) continue;
        const current = dateStats.get(date) ?? { completed: 0, total: 0 };
        current.total += 1;
        if (task.completed) current.completed += 1;
        dateStats.set(date, current);
    }

    for (const stat of dateStats.values()) {
        stat.rate = stat.total
            ? Math.round(stat.completed / stat.total * 100)
            : 0;
    }

    return { dateStats };
}

function updateProgressUI(tasks = allTasks) {
    const snapshot = progressSnapshot(tasks);

    for (const panel of dv.container.querySelectorAll(".research-day-panel")) {
        const stat = snapshot.dateStats.get(panel.dataset.date)
            ?? { rate: 0, completed: 0, total: 0 };
        const value = panel.querySelector(".research-day-rate");
        const count = panel.querySelector(".research-day-count");
        const bar = panel.querySelector(".research-progress-bar i");
        if (value) value.textContent = `${stat.rate}%`;
        if (count) count.textContent = `${stat.completed} / ${stat.total} 已完成`;
        if (bar) bar.style.width = `${stat.rate}%`;

        const tab = dv.container.querySelector(
            `.research-day-tab[data-research-date="${panel.dataset.date}"]`
        );
        tab?.classList.toggle(
            "all-completed",
            stat.total > 0 && stat.completed === stat.total
        );
    }

    renderModuleGoals();

    const kpiValues = moduleKpiValues(tasks);
    for (const kpi of dv.container.querySelectorAll(".pos-kpi")) {
        const label = kpi.querySelector("span")?.textContent.trim();
        const value = kpi.querySelector("strong");
        if (value && kpiValues.has(label)) {
            value.textContent = kpiValues.get(label);
        }
    }
}

dv.container.__moduleViewController?.abort();
const moduleViewController = new AbortController();
dv.container.__moduleViewController = moduleViewController;

function renderDailyWeek() {
    const daily = dv.container.querySelector(".research-daily");
    if (!daily) return;
    const label = daily.querySelector("[data-module-week-label]");
    const returnButton = daily.querySelector("[data-module-current-week]");
    const tabs = daily.querySelector(".research-day-tabs");
    const panels = daily.querySelector(".research-day-panels");
    if (label) label.textContent = weekDisplayLabel();
    if (returnButton) {
        returnButton.hidden = toDateKey(viewWeekStart) === toDateKey(currentRealWeekStart);
    }
    if (tabs) tabs.innerHTML = dailyTabsMarkup();
    if (panels) panels.innerHTML = dailyPanelsMarkup();
}

function showWeek(weekStart, selectToday = false) {
    viewWeekStart = startOfWeek(weekStart);
    weekDates = datesForWeek(viewWeekStart);
    activeTaskDateKey = selectToday
        && weekDates.some(date => toDateKey(date) === todayKey)
        ? todayKey
        : toDateKey(weekDates[0]);
    renderDailyWeek();
}

async function refreshModuleTaskData() {
    allTasks = await taskService.loadAllTasks();
    // 目标就是任务，任务一变目标清单和 KPI 都要跟着重算
    rebuildGlobalGoals();
    renderDailyWeek();
    updateProgressUI(allTasks);
}

taskUi.attachTaskMenus(dv.container, {
    onChanged: refreshModuleTaskData
});

dv.container.addEventListener("click", async event => {
    const weekShift = event.target.closest?.("[data-module-week-shift]");
    if (weekShift) {
        const targetWeek = new Date(viewWeekStart);
        targetWeek.setDate(targetWeek.getDate() + Number(weekShift.dataset.moduleWeekShift) * 7);
        showWeek(targetWeek);
        return;
    }

    if (event.target.closest?.("[data-module-current-week]")) {
        showWeek(currentRealWeekStart, true);
        return;
    }

    const taskAction = event.target.closest?.("[data-module-task-action]");
    if (taskAction) {
        const shared = {
            moduleId,
            date: activeTaskDateKey,
            onSaved: refreshModuleTaskData
        };
        if (taskAction.dataset.moduleTaskAction === "add") taskUi.openEditor(shared);
        if (taskAction.dataset.moduleTaskAction === "batch") {
            (async () => {
                const latestTaskUiFactory = new Function(
                    `return ${await app.vault.adapter.read(TASK_UI_PATH)}`
                )();
                const latestTaskUi = latestTaskUiFactory({
                    app,
                    dv,
                    taskService,
                    modules: registeredModules,
                    goals: globalGoals
                });
                latestTaskUi.openBatchPlanner(shared);
            })();
        }
        if (taskAction.dataset.moduleTaskAction === "manage") {
            taskUi.openManager({
                ...shared,
                weekStart: toDateKey(viewWeekStart)
            });
        }
        return;
    }

    // 勾掉目标 = 把那条 [kind:: goal] 任务标记完成；已完成的再点一下退回进行中
    const goalComplete = event.target.closest?.("[data-module-goal-complete]");
    if (goalComplete) {
        const goalId = goalComplete.dataset.moduleGoalComplete;
        const wasDone = globalGoals.find(goal => goal.id === goalId)?.status === "completed";
        try {
            await taskService.setCompleted(goalId, !wasDone);
            await refreshModuleTaskData();
            new Notice(wasDone ? "已取消完成，目标回到进行中" : "目标已完成（划掉留在清单底部，没有删除）");
        } catch (error) {
            new Notice(error.message);
        }
        return;
    }

    if (event.target.closest?.(".module-goal-empty-action")) {
        await app.workspace.openLinkText("00 Home/工作台", "", false);
        return;
    }

    const dayTab = event.target.closest?.("[data-research-date]");
    if (dayTab) {
        const targetDate = dayTab.dataset.researchDate;
        activeTaskDateKey = targetDate;
        for (const button of dv.container.querySelectorAll(
            "[data-research-date]"
        )) {
            const active = button === dayTab;
            button.classList.toggle("active", active);
            button.setAttribute("aria-selected", String(active));
        }
        for (const panel of dv.container.querySelectorAll(
            ".research-day-panel"
        )) {
            panel.hidden = panel.dataset.date !== targetDate;
        }
    }
}, {
    signal: moduleViewController.signal
});

// ===== MODULE TASK CHECKBOX =====

dv.container.addEventListener("change", async (event) => {

    const checkbox = event.target;

    if (!(checkbox instanceof HTMLInputElement)
        || !checkbox.matches(".research-task-checkbox")) return;

    const desiredChecked = checkbox.checked;
    const row = checkbox.closest(".research-task");
    row?.classList.toggle("completed", desiredChecked);

    const file = app.vault.getAbstractFileByPath(
        checkbox.dataset.path
    );

    const lineNumber = Number(
        checkbox.dataset.line
    );

    if (!file || !Number.isInteger(lineNumber) || lineNumber < 0) {
        checkbox.checked = !desiredChecked;
        row?.classList.toggle("completed", checkbox.checked);
        console.error("Module task checkbox has invalid file metadata", {
            path: checkbox.dataset.path,
            line: checkbox.dataset.line
        });
        return;
    }

    try {
        await app.vault.process(file, content => {

            const lines = content.split("\n");
            const sourceLine = lines[lineNumber];

            if (!sourceLine || !/^\s*[-*+]\s+\[[ xX]\]/.test(sourceLine)) {
                throw new Error(
                    `Module task line is no longer valid: ${file.path}:${lineNumber}`
                );
            }

            lines[lineNumber] = sourceLine.replace(
                /^(\s*[-*+]\s+\[)[ xX](\])/,
                `$1${desiredChecked ? "x" : " "}$2`
            );

            return lines.join("\n");
        });

        for (const linkedCheckbox of dv.container.querySelectorAll(
            `.research-task-checkbox[data-path="${CSS.escape(file.path)}"][data-line="${lineNumber}"]`
        )) {
            linkedCheckbox.checked = desiredChecked;
            linkedCheckbox
                .closest(".research-task")
                ?.classList.toggle("completed", desiredChecked);
        }

        const task = allTasks.find(item =>
            item.path === file.path && item.line === lineNumber
        );
        if (task) task.completed = desiredChecked;
        // 勾的这条可能就是目标本身（[kind:: goal]），目标清单要按新状态重建
        rebuildGlobalGoals();
        updateProgressUI(allTasks);
    } catch (error) {
        checkbox.checked = !desiredChecked;
        row?.classList.toggle("completed", checkbox.checked);
        console.error("Failed to update module task", error);
    }
}, {
    signal: moduleViewController.signal
});
