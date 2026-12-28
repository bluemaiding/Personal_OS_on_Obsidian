/*
 * Personal OS Dashboard
 * Main View
 * 模块、目标与任务均从统一 Registry / Goal Data / Tasks 数据源读取。
 */

dv.container.classList.add("pos-dashboard-host");
const ICON_DATA_PATH = "99 System/Assets/Lucide/package/icon-nodes.json";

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

const mainObsidianApi = await loadLocalIconApi();

function moduleIconMarkup(module) {
    return `<span class="pos-registry-icon"
                  data-lucide-icon="${module.iconId || ""}"
                  data-icon-fallback="${module.icon || "◫"}">${module.icon || "◫"}</span>`;
}

// 目标混在任务里看不出来。之前试过在文字前挂一枚 Lucide target 图标，太小太淡等于没有，
// 所以直接明写：文字后面补"（目标）"三个字。纯文本，不依赖图标水合，也不会因为缺字变方块。
function goalKindTagMarkup(text) {
    return getMeta(text, "kind") === "goal"
        ? `<span class="pos-goal-tag">（目标）</span>`
        : "";
}

function hydrateRegistryIcons(scope = dv.container) {
    if (typeof mainObsidianApi.setIcon !== "function") return;
    for (const element of scope.querySelectorAll("[data-lucide-icon]")) {
        if (!element.dataset.lucideIcon) continue;
        element.empty();
        try {
            mainObsidianApi.setIcon(element, element.dataset.lucideIcon);
        } catch (error) {
            element.textContent = element.dataset.iconFallback || "◫";
        }
    }
}

function asBoolean(value, fallback = false) {
    if (value === undefined || value === null || value === "") return fallback;
    return value === true || String(value).toLowerCase() === "true";
}

const registeredModules = Array.from(dv.pages('"99 System/Module Registry"'))
    .map(module => ({
        id: String(module.id ?? ""),
        name: String(module.name ?? "未命名模块"),
        icon: String(module.icon ?? "◫"),
        iconId: String(module.icon_id ?? ""),
        order: Number(module.order) || 0,
        enabled: asBoolean(module.enabled, true),
        page: String(module.page ?? ""),
        isTemporary: asBoolean(module.is_temporary, false),
        // 任务的小分类：NJU学习 用知识库课程，其它模块用这里配的 subcategories
        subcategories: (Array.isArray(module.subcategories)
            ? module.subcategories
            : String(module.subcategories ?? "").split(/[,，、]/)
        ).map(item => String(item).trim()).filter(Boolean)
    }))
    .filter(module => module.id && module.name)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "zh-CN"));

const enabledModules = registeredModules.filter(module => module.enabled);
const formalModules = enabledModules.filter(module => !module.isTemporary);
const moduleById = new Map(registeredModules.map(module => [module.id, module]));
const moduleByName = new Map(registeredModules.map(module => [module.name, module]));

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

const DASHBOARD_PAGE_PATH = "00 Home/工作台.md";
const DEFAULT_HERO_TEXT = "要成功，先发疯，不顾一切向前冲";
const dashboardPage = dv.page("00 Home/工作台");
let heroQuoteText = String(dashboardPage?.hero_text ?? "").trim()
    || DEFAULT_HERO_TEXT;
function getQuoteSizeClass(text) {
    const length = Array.from(String(text ?? "")).length;
    if (length <= 28) return "quote-xl";
    if (length <= 48) return "quote-lg";
    if (length <= 72) return "quote-md";
    if (length <= 96) return "quote-sm";
    if (length <= 120) return "quote-xs";
    return "quote-extreme";
}

const heroQuoteSizeClass = getQuoteSizeClass(heroQuoteText);

const dashboardRoot = document.createElement("div");
dashboardRoot.className = "pos-dashboard pos-dashboard-main";
function getHeroDateTime() {
    const now = new Date();

    const date = new Intl.DateTimeFormat("zh-CN", {
        year: "numeric",
        month: "long",
        day: "numeric",
        weekday: "short"
    })
        .format(now)
        .replace("周", "周");

    const time = new Intl.DateTimeFormat("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
    }).format(now);

    return `${date} · ${time}`;
}

const heroDateTime = getHeroDateTime();
dashboardRoot.innerHTML = `
  <section class="pos-hero pos-main-hero">
    <div class="pos-hero-copy">
      <div class="pos-quote-row">
        <div class="pos-quote ${heroQuoteSizeClass}" data-hero-quote>${escapeHtml(heroQuoteText)}</div>
        <button type="button" class="pos-hero-quote-edit" data-hero-quote-edit aria-label="修改 Hero 文字" title="修改 Hero 文字">✎</button>
      </div>
    </div>

    <div class="pos-hero-right">
      <div class="pos-date">${heroDateTime}</div>
      <div class="pos-kpis">
        <div class="pos-kpi"><span>本周执行率</span><strong>--</strong></div>
        <div class="pos-kpi"><span>已完成任务</span><strong>--</strong></div>
        <div class="pos-kpi"><span>今日完成</span><strong>--</strong></div>
        <div class="pos-kpi"><span>已记录天数</span><strong>--</strong></div>
      </div>
    </div>
  </section>

  <nav class="pos-nav" style="--pos-nav-count:${formalModules.length + 2}">
    <div class="active">▦ 总览</div>
    ${formalModules.map(module => `
        <div data-module-id="${module.id}" data-page="${module.page}">
            ${moduleIconMarkup(module)} ${module.name}
        </div>`).join("")}
    <div data-system-page="00 Home/模块管理">⚙ 模块管理</div>
  </nav>

  <section class="pos-today">
    <div class="pos-today-label"><span>今</span><span>日</span><span>焦</span><span>点</span></div>
    <div class="pos-focus-track"></div>
  </section>

  <section class="pos-panel pos-week">
    <div class="pos-week-head">
      <div class="pos-panel-title" id="pos-week-title">本周</div>
      <div class="pos-week-nav">
        <button type="button" data-week-shift="-1" aria-label="上一周">‹</button>
        <button type="button" data-week-shift="0">本周</button>
        <button type="button" data-week-shift="1" aria-label="下一周">›</button>
      </div>
    </div>
    <div class="pos-week-track" id="pos-week-track"></div>
  </section>

  <section class="pos-mid">
    <div class="pos-panel">
      <div class="pos-panel-title">⚡ 快速添加任务</div>
      <div class="pos-quick-form">

    <input
        id="pos-task-input"
        type="text"
        placeholder="输入任务内容..."
    >

    <!-- 第一排：优先级 / 分类（模块） -->
    <div class="pos-quick-row pos-quick-row-primary">

        <select id="pos-task-priority">
            <option value="P0">P0</option>
            <option value="P1" selected>P1</option>
            <option value="P2">P2</option>
        </select>

        <select id="pos-task-module">
            ${enabledModules.map(module => `
                <option value="${module.id}">${module.name}</option>
            `).join("")}
        </select>

    </div>

    <!-- 第二排：关联课程/分类 / 日期（这个模块没配分类时，日期整格让满） -->
    <div class="pos-quick-row pos-quick-row-fields">

        <select id="pos-task-course" aria-label="课程" hidden></select>

        <input id="pos-task-date" type="date" aria-label="任务日期" title="点左侧栏月历的任意一天，这里就跟着定到那天">

    </div>

    <!-- 第三排：关联目标 -->
    <div class="pos-quick-row pos-quick-row-goal">

        <select id="pos-task-goal" aria-label="关联目标">
            <option value="">不关联目标</option>
        </select>

    </div>

    <!-- 第四排：三个操作 -->
    <div class="pos-quick-row pos-quick-row-actions">

        <button id="pos-add-task">
            ＋ 创建任务
        </button>

        <button id="pos-open-batch-planner" type="button">
            批量规划
        </button>

        <button id="pos-open-task-manager" type="button">
            任务管理
        </button>

    </div>

</div>

      <!-- 设立目标：目标就是一种带 [kind:: goal] 的长期任务 -->
      <div class="pos-goal-panel">
        <div class="pos-goal-panel-title">◎ 设立目标</div>

        <div class="pos-quick-row pos-quick-row-goal">
            <input id="pos-goal-input" type="text" placeholder="目标是什么…" aria-label="目标名称">
        </div>

        <div class="pos-quick-row pos-quick-row-fields">
            <select id="pos-goal-module" aria-label="所属模块">
                ${enabledModules.map(module => `
                    <option value="${module.id}">${module.name}</option>
                `).join("")}
            </select>

            <input id="pos-goal-date" type="date" aria-label="终止日期" title="最晚什么时候要完成">
        </div>

        <div class="pos-quick-row pos-quick-row-actions">
            <select id="pos-goal-link" aria-label="关联已有任务">
                <option value="">不关联已有任务</option>
            </select>
            <button id="pos-add-goal" type="button">＋ 设立目标</button>
        </div>
      </div>
    </div>
    <div class="pos-mid-col">
      <div class="pos-panel">
        <div class="pos-panel-title">本周总览</div>
        <div id="pos-weekly-signal" class="pos-weekly-signal"></div>
      </div>
      <!-- 目标清单：设立完就在这里，勾掉的也留着（划掉沉底），不会一勾就没 -->
      <div class="pos-panel pos-goal-overview">
        <div class="pos-goal-overview-head">
          <div class="pos-panel-title">◎ 目标</div>
          <div id="pos-goal-summary" class="pos-goal-summary"></div>
        </div>
        <div id="pos-goal-list" class="pos-goal-list"></div>
      </div>
    </div>
    <div class="pos-panel pos-deadline">
      <div class="pos-deadline-head">
        <div class="pos-panel-title">⏳ 截止与逾期</div>
        <div id="pos-deadline-summary" class="pos-deadline-summary"></div>
      </div>
      <div id="pos-deadline-list" class="pos-deadline-list"></div>
    </div>
  </section>

  <section class="pos-panel pos-direction">
    <div class="pos-panel-title">方向推进</div>
    <div class="pos-direction-grid" id="pos-direction-grid"></div>
  </section>

  <section class="pos-bottom">
    <div class="pos-panel">
      <div class="pos-panel-title">✨ AI 复盘</div>
      <div id="pos-ai-review" class="pos-ai-review"></div>
    </div>
  </section>
`;

// Dataview 每次重跑这个视图都会从头执行一遍：Shell/Module 用的是 dv.container.innerHTML（天然覆盖），
// 这里是 appendChild，不清旧副本就会在同一个容器里叠出第二份、第三份工作台（下面那份空的"replicate"就是它）。
for (const staleRoot of dv.container.querySelectorAll(".pos-dashboard-main")) staleRoot.remove();

dv.container.appendChild(dashboardRoot);

const heroQuoteElement = dashboardRoot.querySelector("[data-hero-quote]");
const heroQuoteEditButton = dashboardRoot.querySelector("[data-hero-quote-edit]");
const heroQuoteSizeClasses = [
    "quote-xl", "quote-lg", "quote-md", "quote-sm", "quote-xs", "quote-extreme"
];

function applyHeroQuoteText(value) {
    heroQuoteText = value;
    heroQuoteElement.textContent = value;
    heroQuoteElement.classList.remove(...heroQuoteSizeClasses);
    heroQuoteElement.classList.add(getQuoteSizeClass(value));
}

function openHeroQuoteEditor() {
    document.querySelector(".pos-hero-editor-layer")?.remove();

    const layer = document.createElement("div");
    layer.className = "pos-hero-editor-layer";
    layer.innerHTML = `
        <section class="pos-hero-editor-modal" role="dialog" aria-modal="true" aria-labelledby="pos-hero-editor-title">
            <div class="pos-hero-editor-header">
                <h3 id="pos-hero-editor-title">修改 Hero 文字</h3>
                <button type="button" class="pos-hero-editor-close" aria-label="关闭">×</button>
            </div>
            <label class="pos-hero-editor-field">
                <span>Hero 文字</span>
                <textarea rows="3" maxlength="160" placeholder="输入想显示在总页上的文字"></textarea>
            </label>
            <div class="pos-hero-editor-actions">
                <button type="button" class="pos-hero-editor-cancel">取消</button>
                <button type="button" class="pos-hero-editor-save">保存</button>
            </div>
        </section>
    `;

    const input = layer.querySelector("textarea");
    const saveButton = layer.querySelector(".pos-hero-editor-save");
    const closeEditor = () => {
        document.removeEventListener("keydown", handleKeydown);
        layer.remove();
    };
    const handleKeydown = event => {
        if (event.key === "Escape") closeEditor();
    };

    input.value = heroQuoteText;
    layer.querySelector(".pos-hero-editor-close")?.addEventListener("click", closeEditor);
    layer.querySelector(".pos-hero-editor-cancel")?.addEventListener("click", closeEditor);
    layer.addEventListener("click", event => {
        if (event.target === layer) closeEditor();
    });
    saveButton?.addEventListener("click", async () => {
        const nextText = input.value.trim();
        if (!nextText) {
            new Notice("Hero 文字不能为空");
            input.focus();
            return;
        }
        if (nextText === heroQuoteText) {
            closeEditor();
            return;
        }

        const dashboardFile = app.vault.getAbstractFileByPath(DASHBOARD_PAGE_PATH);
        if (!dashboardFile) {
            new Notice("找不到工作台页面，无法保存 Hero 文字");
            return;
        }

        saveButton.disabled = true;
        try {
            await app.fileManager.processFrontMatter(dashboardFile, frontmatter => {
                frontmatter.hero_text = nextText;
            });
            applyHeroQuoteText(nextText);
            closeEditor();
            new Notice("Hero 文字已更新");
        } catch (error) {
            saveButton.disabled = false;
            new Notice(`Hero 文字保存失败：${error.message}`);
        }
    });

    document.addEventListener("keydown", handleKeydown);
    document.body.appendChild(layer);
    requestAnimationFrame(() => {
        input.focus();
        input.select();
    });
}

heroQuoteEditButton?.addEventListener("click", openHeroQuoteEditor);

// ===== TODAY FOCUS REAL TASKS =====

const TASK_SERVICE_PATH = "99 System/Services/task-service.js";
const taskServiceFactory = new Function(
    `return ${await app.vault.adapter.read(TASK_SERVICE_PATH)}`
)();
const taskService = taskServiceFactory(app);
let allTasks = await taskService.loadAllTasks();

const now = new Date();

const today =
    now.getFullYear() + "-" +
    String(now.getMonth() + 1).padStart(2, "0") + "-" +
    String(now.getDate()).padStart(2, "0");

function getMeta(text, key) {
    const match = text.match(
        new RegExp(`\\[${key}::\\s*([^\\]]+)\\]`)
    );

    return match ? match[1].trim() : "";
}

function cleanTaskText(text) {
    // 用通用式子剥掉所有 [key:: value] 内联元数据，新增字段不用再改这里
    return text
        .replace(/\[[A-Za-z0-9_-]+::[^\]]*\]/g, "")
        .replace(/\s{2,}/g, " ")
        .trim();
}

function taskModuleId(text) {
    const stableId = getMeta(text, "module_id");
    if (stableId) return stableId;
    return moduleByName.get(getMeta(text, "module"))?.id ?? "";
}

// 每日习惯类任务（签到、背单词）：列表里一律垫底，别抢真正要事的位置
function isDailyTask(task) {
    return getMeta(task.text ?? task, "kind") === "daily";
}

// ===== GLOBAL GOAL DATA =====
// 目标不再是 `02 Modules/*/Goals/*.md` 那套独立文件，而是**一种任务**：
// 带 `[kind:: goal]` 的任务就是目标，它的 `[date::]` 就是终止日，
// 别的任务用现成的 `[goal_id:: 目标的 task_id]` 挂上去。只有一层，没有总/阶段/周。

function isGoalTask(task) {
    return getMeta(task.text ?? task, "kind") === "goal";
}

let globalGoals = [];

function rebuildGlobalGoals() {
    globalGoals = allTasks.filter(isGoalTask).map(task => {
        const text = task.text ?? String(task);
        const moduleId = getMeta(text, "module_id") || moduleByName.get(getMeta(text, "module"))?.id || "";
        return {
            id: getMeta(text, "task_id"),
            module_id: moduleId,
            module: moduleById.get(moduleId)?.name ?? getMeta(text, "module"),
            type: "goal",
            parent_id: "",
            title: cleanTaskText(text),
            status: task.completed ? "completed" : "active",
            start_date: "",
            end_date: getMeta(text, "date"),
            manual_progress: "",
            order: 0
        };
    });
    return globalGoals;
}

rebuildGlobalGoals();

// 目标面板的控件与渲染函数在下面的"设立目标"接线段里；统计刷新可能在那之前就跑到，
// 用一个开关挡住，避免读到还没初始化的控件（函数声明会提升，调用不会）
let goalPanelReady = false;

function goalDateKey(value) {
    if (value?.toFormat) return value.toFormat("yyyy-MM-dd");
    return String(value ?? "").slice(0, 10);
}

// 没做完、也没过期太久的算"当前目标"；排序按终止日近的在前
function isGoalCurrent(goal) {
    return goal.status !== "completed";
}

const GOAL_PROGRESS_PATH = "99 System/Services/goal-progress.js";
const goalKit = new Function(
    `return ${await app.vault.adapter.read(GOAL_PROGRESS_PATH)}`
)()();

// 进度算法统一走 goal-progress.js：子树任务按条数加权，没任务时用手填 progress
function goalStats(goalId) {
    return goalKit.statsFor(
        globalGoals.find(item => item.id === goalId),
        globalGoals,
        allTasks,
        task => getMeta(task.text, "goal_id")
    );
}

function goalProgress(goalId) {
    return goalStats(goalId).percent ?? 0;
}

const GOAL_STATUS_LABELS = {
    pending: "未开始", active: "进行中", completed: "已完成", paused: "已暂停"
};

function progressRing(goal) {
    if (!goal) return `<div class="pos-progress-ring is-blank" style="--p:0">—</div>`;
    const stats = goalStats(goal.id);
    if (stats.percent === null) {
        return `<div class="pos-progress-ring is-blank" style="--p:0" title="还没挂任务">${escapeHtml(GOAL_STATUS_LABELS[goal.status] ?? goal.status)}</div>`;
    }
    return `
        <div class="pos-progress-ring" style="--p:${stats.percent}"
             title="${stats.source === "tasks" ? `${stats.done}/${stats.total} 条任务` : "手填进度"}">
            ${stats.percent}%
        </div>`;
}

function availableGoalsForModule(moduleId) {
    return globalGoals
        .filter(goal => goal.module_id === moduleId && goal.status !== "completed")
        .sort((a, b) => String(a.end_date || "9999").localeCompare(String(b.end_date || "9999")));
}

// 全部未到期目标（工作台的"设立目标"那一栏要列出来）
function openGoals() {
    return globalGoals
        .filter(goal => goal.status !== "completed")
        .sort((a, b) => String(a.end_date || "9999").localeCompare(String(b.end_date || "9999")));
}

// 清单要"全部目标"：没完成的按终止日排前面，完成的沉到底部划掉。
// 勾一下绝不会凭空消失（之前一勾就没影了，看起来像把目标删了）
function goalsForList() {
    const open = openGoals();
    const done = globalGoals
        .filter(goal => goal.status === "completed")
        .sort((a, b) => String(b.end_date || "").localeCompare(String(a.end_date || "")));
    return [...open, ...done];
}

const DATE_FIELD_PATH = "99 System/Services/date-field.js";
const dateKit = new Function(
    `return ${await app.vault.adapter.read(DATE_FIELD_PATH)}`
)()();
dateKit.attach(dv.container, {
    onInvalid: (input, raw) => new Notice(`"${raw}" 没认出来，已还原（可以打 10/15、1015、明天、下周五）`)
});

const TASK_UI_PATH = "99 System/Services/task-ui.js";
const taskUiFactory = new Function(
    `return ${await app.vault.adapter.read(TASK_UI_PATH)}`
)();
const taskUi = taskUiFactory({
    app,
    dv,
    taskService,
    dateKit,
    modules: enabledModules,
    goals: globalGoals
});

const focus = dv.container.querySelector(".pos-today");
let selectedFocusDate = today;

function shiftFocusDate(dateKey, days) {
    const date = new Date(`${dateKey}T00:00:00`);
    date.setDate(date.getDate() + days);
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");
}

function renderFocus(dateKey) {
    selectedFocusDate = dateKey;
    // 通知侧栏日历把同一天标成"工作台在看"
    window.__posFocusDate = dateKey;
    app.workspace.trigger?.("personal-os:focus-date", dateKey);
    const selectedTasks = allTasks.filter(task =>
        getMeta(task.text, "date") === selectedFocusDate
    );

    // 只渲染当天真的有任务的模块列；一个都没有时显示一张空的提示卡
    // 排序：没做的在前 → 每日习惯（kind:: daily）垫底 → 其余保持日期→优先级→标题
    const focusGroups = enabledModules
        .map(module => ({
            module,
            moduleTasks: selectedTasks
                .filter(task => taskModuleId(task.text) === module.id)
                .sort((a, b) => Number(a.completed) - Number(b.completed)
                    || Number(isDailyTask(a)) - Number(isDailyTask(b)))
        }))
        .filter(group => group.moduleTasks.length);

    focus.innerHTML = `
    <div class="pos-today-label">
        <div class="pos-today-label-text">
            <span>今</span><span>日</span><span>焦</span><span>点</span>
        </div>
        <div class="pos-focus-date-switcher" title="${escapeHtml(selectedFocusDate)}">
            <button type="button" data-focus-date-shift="-1" aria-label="查看前一天">‹</button>
            <button type="button" data-focus-date-picker-trigger aria-label="选择日期">今</button>
            <button type="button" data-focus-date-shift="1" aria-label="查看后一天">›</button>
            <input
                class="pos-focus-date-picker"
                type="date"
                value="${escapeHtml(selectedFocusDate)}"
                aria-label="选择要查看的任务日期"
            >
        </div>
    </div>

    <div class="pos-focus-track" style="--pos-focus-count:${Math.max(focusGroups.length, 1)}">
    ${focusGroups.length ? focusGroups.map(({ module, moduleTasks }) => `
            <div class="pos-focus-card">
                <strong>${moduleIconMarkup(module)} ${escapeHtml(module.name)}</strong>
                <div class="pos-focus-task-list">
                    ${moduleTasks.map(task => `
                        <div class="pos-real-task ${task.completed ? "completed" : ""}" data-task-id="${escapeHtml(getMeta(task.text, "task_id"))}">
                            <input
                                type="checkbox"
                                class="pos-task-checkbox"
                                data-path="${escapeHtml(task.path)}"
                                data-line="${task.line}"
                                ${task.completed ? "checked" : ""}
                            >
                            <span class="pos-priority priority-${escapeHtml((getMeta(task.text, "priority") || "P2").toLowerCase())}">${escapeHtml(getMeta(task.text, "priority") || "P2")}</span>
                            <span class="pos-task-text">${escapeHtml(cleanTaskText(task.text))}</span>${goalKindTagMarkup(task.text)}
                            ${getMeta(task.text, "course")
                                ? `<span class="pos-course-chip" title="分类">${escapeHtml(getMeta(task.text, "course"))}</span>`
                                : ""}
                            ${taskUi.taskMenuMarkup(getMeta(task.text, "task_id"))}
                        </div>
                    `).join("")}
                </div>
            </div>
        `).join("") : `
            <div class="pos-focus-card pos-focus-card-empty">
                <strong>${escapeHtml(selectedFocusDate)} 暂无安排</strong>
                <div class="pos-focus-task-list">
                    <div class="pos-empty-task">这一天还没有任务。可以在下面"快速添加任务"里建一条，或用"批量规划"一次排好几天。</div>
                </div>
            </div>
        `}
    </div>`;

    hydrateRegistryIcons(focus);
    syncWeekToFocus(selectedFocusDate);
    renderWeekStrip();
    renderDeadlines();
}

focus.addEventListener("click", event => {
    const shiftButton = event.target.closest("[data-focus-date-shift]");
    if (shiftButton) {
        renderFocus(
            shiftFocusDate(selectedFocusDate, Number(shiftButton.dataset.focusDateShift))
        );
        return;
    }
    if (event.target.closest("[data-focus-date-picker-trigger]")) {
        const picker = focus.querySelector(".pos-focus-date-picker");
        if (typeof picker?.showPicker === "function") picker.showPicker();
        else picker?.click();
    }
});

// ===== CHECKBOX WRITE BACK =====

focus.addEventListener("change", async event => {
    const cb = event.target;
    if (cb.matches?.(".pos-focus-date-picker")) {
        if (cb.value) renderFocus(cb.value);
        return;
    }
    if (!cb.matches?.(".pos-task-checkbox")) return;

    const file = app.vault.getAbstractFileByPath(cb.dataset.path);
    const lineNumber = Number(cb.dataset.line);
    if (!file) return;

    await app.vault.process(file, content => {
        const lines = content.split("\n");
        lines[lineNumber] = lines[lineNumber].replace(
            /^(\s*)- \[[ xX]\]/,
            cb.checked ? "$1- [x]" : "$1- [ ]"
        );
        return lines.join("\n");
    });

    const task = allTasks.find(item =>
        item.path === cb.dataset.path && item.line === lineNumber
    );
    if (task) task.completed = cb.checked;
    cb.closest(".pos-real-task")
        ?.classList.toggle("completed", cb.checked);

    await refreshDashboardStats();
});

// ===== 本周七天横条 =====
// 注意：renderFocus() 会回调 renderWeekStrip()，所以这里的变量与函数必须先于首次 renderFocus 声明。
// 要排到更远：点左侧栏月历的任意一天（会把下面"快速添加"的日期定到那天），或用批量规划的月历。

const weekTrack = dv.container.querySelector("#pos-week-track");
const weekTitle = dv.container.querySelector("#pos-week-title");
let weekOffset = 0;
const WEEKDAY_NAMES = ["日", "一", "二", "三", "四", "五", "六"];

function keyOfDate(date) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");
}

function mondayOf(date) {
    const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const weekday = copy.getDay();
    copy.setDate(copy.getDate() - (weekday === 0 ? 6 : weekday - 1));
    return copy;
}

function weekDates() {
    const start = mondayOf(new Date());
    start.setDate(start.getDate() + weekOffset * 7);
    return Array.from({ length: 7 }, (_, index) => {
        const date = new Date(start);
        date.setDate(start.getDate() + index);
        return { key: keyOfDate(date), date };
    });
}

// 焦点跳到别的时间（点逾期 DDL、侧栏日历跨月）时，横条跟着翻到那一周
function syncWeekToFocus(dateKey) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey ?? ""))) return;
    const [y, m, d] = dateKey.split("-").map(Number);
    const weeks = Math.round(
        (mondayOf(new Date(y, m - 1, d)) - mondayOf(new Date())) / (7 * 86400000)
    );
    weekOffset = Math.max(-52, Math.min(52, weeks));
}

function renderWeekStrip() {
    if (!weekTrack) return;

    const days = weekDates();
    const first = days[0].date;
    const last = days[6].date;
    const range = `${first.getMonth() + 1}.${first.getDate()} – ${last.getMonth() + 1}.${last.getDate()}`;
    weekTitle.textContent = weekOffset === 0
        ? `本周 ｜ ${range}`
        : `${weekOffset > 0 ? "往后" : "往前"} ${Math.abs(weekOffset)} 周 ｜ ${range}`;

    weekTrack.innerHTML = days.map(({ key, date }) => {
        const tasks = allTasks.filter(task => getMeta(task.text, "date") === key);
        const done = tasks.filter(task => task.completed).length;
        const pending = tasks.length - done;
        const percent = tasks.length ? Math.round(done / tasks.length * 100) : 0;
        const state = !tasks.length ? "is-empty" : pending ? "is-open" : "is-clear";
        const marks = [
            key === today ? "is-today" : "",
            key === selectedFocusDate ? "is-selected" : ""
        ].join(" ");

        return `
            <button type="button" class="pos-week-day ${state} ${marks}"
                    data-week-date="${key}"
                    title="${key}：${done}/${tasks.length} 已完成">
                <span class="pos-week-weekday">周${WEEKDAY_NAMES[date.getDay()]}</span>
                <span class="pos-week-num">${date.getDate()}</span>
                <span class="pos-week-count">${tasks.length ? (pending ? `${pending} 待` : "完成") : "—"}</span>
                <span class="pos-week-bar"><i style="width:${percent}%"></i></span>
            </button>`;
    }).join("");
}

renderWeekStrip();

// 监听挂在整块面板上：‹ 本周 › 在 .pos-week-head 里，是 #pos-week-track 的兄弟节点
const weekPanel = dv.container.querySelector(".pos-week");

// ===== 截止与逾期 =====
// 直接用任务已有的 date 当截止日：date 过了还没勾掉 = 逾期。

const deadlinePanel = dv.container.querySelector(".pos-deadline");
const deadlineList = dv.container.querySelector("#pos-deadline-list");
const deadlineSummary = dv.container.querySelector("#pos-deadline-summary");
const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2 };

function daysBetweenKeys(fromKey, toKey) {
    const a = parseTaskDate(fromKey);
    const b = parseTaskDate(toKey);
    if (!a || !b) return 0;
    return Math.round((b - a) / 86400000);
}

function deadlineBuckets() {
    const buckets = { overdue: [], today: [], week: [], month: [], later: [] };

    for (const task of allTasks.filter(item => !item.completed)) {
        const date = getMeta(task.text, "date");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const item = { task, date, delta: daysBetweenKeys(today, date) };
        if (item.delta < 0) buckets.overdue.push(item);
        else if (item.delta === 0) buckets.today.push(item);
        else if (item.delta <= 7) buckets.week.push(item);
        else if (item.delta <= 30) buckets.month.push(item);
        else buckets.later.push(item);
    }

    for (const list of Object.values(buckets)) {
        list.sort((a, b) => Number(isDailyTask(a.task)) - Number(isDailyTask(b.task))
            || a.date.localeCompare(b.date)
            || (PRIORITY_RANK[getMeta(a.task.text, "priority")] ?? 9)
            - (PRIORITY_RANK[getMeta(b.task.text, "priority")] ?? 9));
    }

    return buckets;
}

function deadlineRowMarkup(item) {
    const { task, date, delta } = item;
    const label = delta < 0 ? `逾期 ${-delta} 天`
        : delta === 0 ? "今天"
        : delta === 1 ? "明天"
        : `还有 ${delta} 天`;
    const moduleId = getMeta(task.text, "module_id");
    const moduleName = moduleById.get(moduleId)?.name ?? getMeta(task.text, "module") ?? "";
    // 有课程时右侧直接显示课程名，比" NJU学习"更具体
    const course = getMeta(task.text, "course");
    const tag = course || moduleName;
    const urgency = delta < 0 ? "is-late" : delta <= 1 ? "is-near" : "";
    const active = date === selectedFocusDate ? " is-active" : "";
    // 优先级决定这一行文字的颜色（P0红/P1蓝/P2绿）；认不出 P0~P2 就按 P2 走，不拼脏 class
    const prioRaw = String(getMeta(task.text, "priority") || "P2").toUpperCase();
    const prio = " prio-" + (/^P[012]$/.test(prioRaw) ? prioRaw.toLowerCase() : "p2");

    return `
        <button type="button" class="pos-deadline-row${active}${prio}" data-deadline-date="${escapeHtml(date)}"
                title="${escapeHtml(`${date} · ${moduleName}${course ? ` · ${course}` : ""}`)}">
            <span class="pos-deadline-when ${urgency}">${label}</span>
            <span class="pos-deadline-text"><i class="pos-deadline-title">${escapeHtml(cleanTaskText(task.text))}</i>${goalKindTagMarkup(task.text)}</span>
            <span class="pos-deadline-module">${escapeHtml(tag)}</span>
        </button>`;
}

function renderDeadlines() {
    if (!deadlineList) return;

    const buckets = deadlineBuckets();
    deadlineSummary.innerText = `逾期 ${buckets.overdue.length} · 今天 ${buckets.today.length}`
        + ` · 七天内 ${buckets.week.length} · 30 天内 ${buckets.month.length} · 更远 ${buckets.later.length}`;

    const total = buckets.overdue.length + buckets.today.length
        + buckets.week.length + buckets.month.length + buckets.later.length;
    if (!total) {
        deadlineList.innerHTML = `<div class="pos-empty-task">没有未完成的事项在倒计时。</div>`;
        return;
    }

    const groups = [
        ["逾期", buckets.overdue],
        ["今天到期", buckets.today],
        ["未来 7 天", buckets.week],
        ["未来 8–30 天", buckets.month],
        ["更往后", buckets.later]
    ];

    deadlineList.innerHTML = groups.filter(([, items]) => items.length).map(([title, items]) => `
        <div class="pos-deadline-group">
            <div class="pos-deadline-group-title">${title}</div>
            ${items.map(deadlineRowMarkup).join("")}
        </div>`).join("");
    hydrateRegistryIcons(deadlineList);
}

deadlinePanel?.addEventListener("click", event => {
    const row = event.target.closest("[data-deadline-date]");
    if (!row) return;
    renderFocus(row.dataset.deadlineDate);
});

// 首次渲染焦点：放在这里是因为 renderFocus() 会连带刷新截止面板，
// 而那需要上面的 deadline* 常量先初始化好。
// 侧栏日历点击某天时会写入 window.__posFocusDate，这里作为初始焦点日期。
renderFocus(/^\d{4}-\d{2}-\d{2}$/.test(window.__posFocusDate ?? "") ? window.__posFocusDate : today);

weekPanel?.addEventListener("click", event => {
    const shift = event.target.closest("[data-week-shift]");
    if (shift) {
        weekOffset = Number(shift.dataset.weekShift) || 0;
        renderWeekStrip();
        return;
    }
    const day = event.target.closest("[data-week-date]");
    if (!day) return;
    window.__posFocusDate = day.dataset.weekDate;
    renderFocus(day.dataset.weekDate);
    renderWeekStrip();
    // 点横条里的某天 = 顺手把"快速添加"的日期也定到那天（和侧栏月历同一套联动）
    if (quickDateInput) {
        quickDateInput.value = day.dataset.weekDate;
        window.__posQuickAddDate = day.dataset.weekDate;
    }
});

taskUi.attachTaskMenus(focus, {
    onChanged: async () => {
        allTasks = await taskService.loadAllTasks(); rebuildGlobalGoals();
        renderFocus(selectedFocusDate);
        await refreshDashboardStats();
    }
});

// ===== QUICK ADD =====

const quickDateInput = dv.container.querySelector("#pos-task-date");
const quickTitleInput = dv.container.querySelector("#pos-task-input");
const quickModuleSelect = dv.container.querySelector("#pos-task-module");
const quickGoalSelect = dv.container.querySelector("#pos-task-goal");
const quickCourseSelect = dv.container.querySelector("#pos-task-course");
const quickAddButton = dv.container.querySelector("#pos-add-task");
const quickBatchButton = dv.container.querySelector("#pos-open-batch-planner");
const quickManagerButton = dv.container.querySelector("#pos-open-task-manager");
// 左侧栏月历点过的日期优先：点哪天就在这天下面排任务（没点过才回到今天）
quickDateInput.value = /^\d{4}-\d{2}-\d{2}$/.test(window.__posQuickAddDate ?? "")
    ? window.__posQuickAddDate
    : today;

// 侧栏月历 → 快速添加日期的联动挂在 document 上，而不是写进日历插件：
// 插件本体要重启 Obsidian 才更新，而这份 view.js 每次渲染都重读，改完就能用。
// 用全局标记防重复挂（Dataview 每 10 秒会重跑这段），捕获阶段先于插件自己的点击处理。
if (!window.__posCalendarQuickAddHook) {
    window.__posCalendarQuickAddHook = true;
    document.addEventListener("click", event => {
        const cell = event.target?.closest?.(".pos-sidebar-days [data-date]");
        if (!cell) return;
        const date = String(cell.getAttribute("data-date") ?? "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        window.__posQuickAddDate = date;
        for (const input of document.querySelectorAll("#pos-task-date")) input.value = date;
    }, true);
}

const GOAL_TYPE_LABELS = { goal: "目标", main: "总目标", stage: "阶段目标", week: "周目标" };

function refreshHomeQuickGoals() {
    const moduleId = quickModuleSelect.value;
    const moduleName = moduleById.get(moduleId)?.name ?? "该模块";
    const goals = availableGoalsForModule(moduleId);
    const groups = ["goal"].map(type => {
        const items = goals.filter(goal => goal.type === type);
        return items.length
            ? `<optgroup label="${GOAL_TYPE_LABELS[type]}">` + items.map(goal =>
                `<option value="${escapeHtml(goal.id)}">${escapeHtml(goal.title)}</option>`).join("") + `</optgroup>`
            : "";
    }).join("");
    quickGoalSelect.innerHTML = `<option value="">不关联目标</option>`
        + (groups || `<option value="">${escapeHtml(moduleName)}还没有目标</option>`);
    quickGoalSelect.disabled = false;
    // 默认不挂：想挂再选，避免每条任务都被塞进第一个目标
    quickGoalSelect.value = "";
}

quickModuleSelect.addEventListener("change", () => {
    refreshHomeQuickGoals();
    refreshHomeQuickCourses();
});
refreshHomeQuickGoals();

// 小分类：NJU学习 = 知识库课程（插件读来的，读不到就禁用下拉）；
// 其它模块 = 模块注册表里的 subcategories。都写进任务的 [course::] 字段。
function homeCourseNames() {
    const list = window.personalOsCourses?.list;
    return Array.isArray(list) ? list.filter(Boolean) : [];
}

function homeCategoriesFor(module) {
    if (!module) return { label: "分类", names: [] };
    if (module.isTemporary) return { label: "课程", names: homeCourseNames() };
    return { label: "分类", names: module.subcategories ?? [] };
}

function refreshHomeQuickCourses() {
    if (!quickCourseSelect) return;
    const module = moduleById.get(quickModuleSelect.value);
    const { label, names } = homeCategoriesFor(module);
    const emptyText = module?.isTemporary && !names.length ? "没读到课程列表" : `不关联${label}`;
    quickCourseSelect.setAttribute("aria-label", `关联${label}`);
    quickCourseSelect.innerHTML = `<option value="">${escapeHtml(emptyText)}</option>`
        + names.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
    quickCourseSelect.disabled = !names.length;
    quickCourseSelect.hidden = !names.length;
    quickCourseSelect.value = "";
}

refreshHomeQuickCourses();

async function createQuickTask() {
    // 回车和点按钮可能挤在一起触发，按钮在禁用态说明上一次还没写完
    if (quickAddButton.disabled) return;
    const title = quickTitleInput.value.trim();
    const module = moduleById.get(quickModuleSelect.value);
    if (!title) return new Notice("请输入任务内容");
    if (!module) return new Notice("请选择有效模块");
    if (!quickDateInput.value) return new Notice("请选择任务日期");
    quickAddButton.disabled = true;
    try {
        await taskService.create({
            title,
            date: quickDateInput.value,
            module_id: module.id,
            module: module.name,
            priority: dv.container.querySelector("#pos-task-priority").value,
            course: homeCategoriesFor(module).names.includes(quickCourseSelect.value) ? quickCourseSelect.value : "",
            goal_id: quickGoalSelect.value,
            completed: false
        });
        quickTitleInput.value = "";
        allTasks = await taskService.loadAllTasks(); rebuildGlobalGoals();
        renderFocus(selectedFocusDate);
        await refreshDashboardStats();
        new Notice("任务已创建");
    } catch (error) {
        new Notice(error.message);
    } finally {
        quickAddButton.disabled = false;
    }
}

quickAddButton.addEventListener("click", createQuickTask);

// 回车直接建任务。两个坑：
// ① 中文输入法选词那一下也是 Enter，必须用 isComposing 挡掉，否则半截拼音就提交了；
// ② 这个输入框在 contenteditable 的实时预览里，Enter 默认会去拆编辑器里的这一行，
//    所以 preventDefault 要无条件吃掉，只在 key === "Enter" 时才提交。
quickTitleInput.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.keyCode === 13) {
        event.preventDefault();
        if (event.isComposing || event.keyCode === 229) return;
        createQuickTask();
    }
});

// ===== 设立目标（目标 = 带 [kind:: goal] 的任务，date 就是终止日） =====

const goalInput = dv.container.querySelector("#pos-goal-input");
const goalModuleSelect = dv.container.querySelector("#pos-goal-module");
const goalDateInput = dv.container.querySelector("#pos-goal-date");
const goalLinkSelect = dv.container.querySelector("#pos-goal-link");
const goalAddButton = dv.container.querySelector("#pos-add-goal");
const goalList = dv.container.querySelector("#pos-goal-list");

// 默认终止日 = 一个月后（目标是长期的，不该默认落在今天）
const goalDefaultEnd = new Date();
goalDefaultEnd.setDate(goalDefaultEnd.getDate() + 30);
goalDateInput.value = keyOfDate(goalDefaultEnd);

// "关联已有任务"只列本模块、还没挂目标的未完成任务（日常习惯类也不算）
function refreshGoalLinkOptions() {
    const moduleId = goalModuleSelect.value;
    const candidates = allTasks.filter(task => !task.completed
        && getMeta(task.text, "module_id") === moduleId
        && !getMeta(task.text, "goal_id")
        && !isGoalTask(task) && !isDailyTask(task));
    const previous = goalLinkSelect.value;
    goalLinkSelect.innerHTML = `<option value="">不关联已有任务</option>` + candidates.map(task =>
        `<option value="${escapeHtml(getMeta(task.text, "task_id"))}">${escapeHtml(cleanTaskText(task.text))}</option>`).join("");
    if (candidates.some(task => getMeta(task.text, "task_id") === previous)) goalLinkSelect.value = previous;
}

function goalDeadlineLabel(goal) {
    const end = goalDateKey(goal.end_date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return "没设终止日";
    const delta = daysBetweenKeys(today, end);
    if (delta < 0) return `逾期 ${-delta} 天`;
    if (delta === 0) return "今天到期";
    if (delta === 1) return "明天到期";
    return `还剩 ${delta} 天`;
}

function renderGoalList() {
    if (!goalList) return;
    const goals = goalsForList();
    const summary = dv.container.querySelector("#pos-goal-summary");
    if (summary) {
        const open = goals.filter(goal => goal.status !== "completed");
        const lateCount = open.filter(goal => {
            const end = goalDateKey(goal.end_date);
            return /^\d{4}-\d{2}-\d{2}$/.test(end) && daysBetweenKeys(today, end) < 0;
        }).length;
        const doneCount = goals.length - open.length;
        summary.textContent = goals.length
            ? `${open.length} 个进行中${lateCount ? ` · ${lateCount} 个逾期` : ""}`
                + (doneCount ? ` · ${doneCount} 个已完成` : "")
            : "";
    }
    if (!goals.length) {
        goalList.innerHTML = `<div class="pos-goal-empty">还没有目标。上面设一个长期目标，再把日常任务挂上去，这里会自动算进度。</div>`;
        return;
    }
    goalList.innerHTML = goals.map(goal => {
        const stats = goalStats(goal.id);
        const done = goal.status === "completed";
        const end = goalDateKey(goal.end_date);
        const late = !done && /^\d{4}-\d{2}-\d{2}$/.test(end) && daysBetweenKeys(today, end) < 0;
        const percent = done ? 100 : stats.percent;
        const module = moduleById.get(goal.module_id);
        return `
            <div class="pos-goal-item${done ? " is-done" : ""}" data-goal-item="${escapeHtml(goal.id)}">
                <button type="button" class="pos-goal-check" data-goal-complete="${escapeHtml(goal.id)}"
                        title="${done ? "取消完成，目标回到进行中" : "标记完成：不会删除，会划掉留在清单底部"}"
                        aria-label="${done ? "取消完成目标" : "完成目标"}"></button>
                <span class="pos-goal-item-body">
                    <strong><span class="pos-goal-icon" data-lucide-icon="target" aria-hidden="true"></span>${escapeHtml(goal.title)}</strong>
                    <small>${escapeHtml(module?.name ?? goal.module ?? "")} ｜ ${done ? "已完成" : escapeHtml(goalDeadlineLabel(goal))}
                        ｜ ${stats.total ? `${stats.done}/${stats.total} 条任务` : "还没挂任务"}</small>
                    <span class="pos-goal-item-bar"><i style="width:${percent ?? 0}%"></i></span>
                </span>
                <button type="button" class="pos-goal-edit" data-goal-edit="${escapeHtml(goal.id)}"
                        title="编辑目标：改名称、终止日、所属模块">编辑</button>
                <span class="pos-goal-item-percent${late ? " is-late" : ""}">${percent === null ? "—" : `${percent}%`}</span>
            </div>`;
    }).join("");
    // 图标是 data-lucide-icon 占位，渲染完就地水合成 SVG（整页统计刷新也会再补一次）
    hydrateRegistryIcons(goalList);
}

// 目标写完（新建 / 编辑 / 勾选）之后统一走这里：任务表重读、目标模型重建、
// 焦点卡片与清单重画。和"设立目标"按钮里那段保持同一套顺序。
async function reloadAfterGoalWrite() {
    allTasks = await taskService.loadAllTasks();
    rebuildGlobalGoals();
    renderFocus(selectedFocusDate);
    if (goalPanelReady) {
        refreshGoalLinkOptions();
        renderGoalList();
    }
    await refreshDashboardStats();
}

goalModuleSelect.addEventListener("change", refreshGoalLinkOptions);
refreshGoalLinkOptions();
renderGoalList();
goalPanelReady = true;

async function createGoal() {
    if (goalAddButton.disabled) return;
    const title = goalInput.value.trim();
    const module = moduleById.get(goalModuleSelect.value);
    if (!title) return new Notice("请输入目标内容");
    if (!module) return new Notice("请选择有效模块");
    if (!goalDateInput.value) return new Notice("请选择终止日期");
    goalAddButton.disabled = true;
    try {
        const created = await taskService.create({
            title,
            date: goalDateInput.value,
            module_id: module.id,
            module: module.name,
            priority: "P1",
            course: "",
            goal_id: "",
            completed: false,
            metadata: { kind: "goal" }
        });
        const linked = goalLinkSelect.value;
        if (linked && created?.task_id) await taskService.update(linked, { goal_id: created.task_id });
        goalInput.value = "";
        await reloadAfterGoalWrite();
        new Notice(linked ? "目标已设立，那条任务也挂上去了" : "目标已设立");
    } catch (error) {
        new Notice(error.message);
    } finally {
        goalAddButton.disabled = false;
    }
}

goalAddButton.addEventListener("click", createGoal);

// 设立目标同样支持回车（和快速添加一致：输入法选词的 Enter 不算提交）
goalInput.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.keyCode === 13) {
        event.preventDefault();
        if (event.isComposing || event.keyCode === 229) return;
        createGoal();
    }
});

goalList.addEventListener("click", async event => {
    // 铅笔 = 编辑目标：复用任务编辑弹窗（task-ui 会按 [kind:: goal] 自动切成目标口径，
    // 日期那一栏变成"终止日期"，并藏掉对目标没意义的"课程/关联目标"）
    const editButton = event.target.closest?.("[data-goal-edit]");
    if (editButton) {
        taskUi.openEditor({
            mode: "edit",
            taskId: editButton.dataset.goalEdit,
            onSaved: reloadAfterGoalWrite
        });
        return;
    }
    const button = event.target.closest?.("[data-goal-complete]");
    if (!button) return;
    const goalId = button.dataset.goalComplete;
    // 同一个勾是开关：进行中 → 已完成，已完成 → 退回进行中（清单里只是划掉，不删数据）
    const wasDone = globalGoals.find(goal => goal.id === goalId)?.status === "completed";
    try {
        await taskService.setCompleted(goalId, !wasDone);
        await reloadAfterGoalWrite();
        new Notice(wasDone ? "已取消完成，目标回到进行中" : "目标已完成（划掉留在清单底部，没有删除）");
    } catch (error) {
        new Notice(error.message);
    }
});

quickBatchButton.addEventListener("click", async () => {
    const latestTaskUiFactory = new Function(
        `return ${await app.vault.adapter.read(TASK_UI_PATH)}`
    )();
    const latestTaskUi = latestTaskUiFactory({
        app,
        dv,
        taskService,
        dateKit,
        modules: enabledModules,
        goals: globalGoals
    });
    latestTaskUi.openBatchPlanner({
        moduleId: quickModuleSelect.value,
        goalId: quickGoalSelect.value,
        date: quickDateInput.value || today,
        onSaved: async () => {
            allTasks = await taskService.loadAllTasks(); rebuildGlobalGoals();
            renderFocus(selectedFocusDate);
            await refreshDashboardStats();
        }
    });
});

quickManagerButton.addEventListener("click", () => {
    taskUi.openManager({
        weekStart: today,
        onSaved: async () => {
            allTasks = await taskService.loadAllTasks(); rebuildGlobalGoals();
            renderFocus(selectedFocusDate);
            await refreshDashboardStats();
        }
    });
});

// ===== 派生数据与统计渲染（写入后可就地重算，不必等 Dataview 整页重建）=====

function parseTaskDate(value) {
    if (!value) return null;

    const [y, m, d] = value.split("-").map(Number);

    if (!y || !m || !d) return null;

    return new Date(y, m - 1, d);
}

function currentWeekRange() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);

    const weekday = start.getDay();
    start.setDate(
        start.getDate() - (weekday === 0 ? 6 : weekday - 1)
    );

    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    end.setHours(23, 59, 59, 999);

    return { start, end };
}

function computeSignals() {
    const { start, end } = currentWeekRange();

    const weekTasks = allTasks.filter(task => {

        const taskDate = parseTaskDate(
            getMeta(task.text, "date")
        );

        return taskDate &&
            taskDate >= start &&
            taskDate <= end;
    });

    const weekCompleted = weekTasks.filter(
        task => task.completed
    ).length;

    const weekTotal = weekTasks.length;

    const executionRate =
        weekTotal === 0
            ? 0
            : Math.round(
                weekCompleted / weekTotal * 100
            );

    const todayAllTasks = allTasks.filter(task =>
        getMeta(task.text, "date") === today
    );

    const todayCompleted = todayAllTasks.filter(
        task => task.completed
    ).length;

    const unfinishedWeekTasks = weekTasks.filter(t => !t.completed);

    const moduleCount = {};

    weekTasks.forEach(task => {
        const moduleId = taskModuleId(task.text) || "other";
        moduleCount[moduleId] = (moduleCount[moduleId] || 0) + 1;
    });

    const keyModuleId =
        Object.entries(moduleCount)
            .sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    const keyModule = moduleById.get(keyModuleId)?.name ?? (keyModuleId ? "其他" : "暂无");

    const riskTasks = unfinishedWeekTasks.filter(
        task => getMeta(task.text, "priority") === "P0"
    );

    const priorityRank = { P0: 0, P1: 1, P2: 2 };

    const nextTask = [...unfinishedWeekTasks]
        .sort((a, b) =>
            (priorityRank[getMeta(a.text, "priority")] ?? 9) -
            (priorityRank[getMeta(b.text, "priority")] ?? 9)
        )[0];

    return {
        weekTasks,
        weekCompleted,
        weekTotal,
        executionRate,
        todayCompleted,
        todayTotal: todayAllTasks.length,
        unfinishedWeekTasks,
        keyModule,
        riskTasks,
        nextTask
    };
}

function setKpi(label, value) {

    const cards =
        dv.container.querySelectorAll(".pos-kpi");

    for (const card of cards) {

        const title =
            card.querySelector("span")?.textContent.trim();

        if (title === label) {
            card.querySelector("strong").textContent = value;
        }
    }
}

function renderKpis(signals) {
    setKpi(
        "本周执行率",
        `${signals.executionRate}%`
    );

    setKpi(
        "已完成任务",
        `${signals.weekCompleted}/${signals.weekTotal}`
    );

    setKpi(
        "今日完成",
        `${signals.todayCompleted}/${signals.todayTotal}`
    );
}
// ===== DIRECTION PROGRESS =====
const directionGrid = dv.container.querySelector("#pos-direction-grid");

function renderDirectionGrid() {
    directionGrid.style.setProperty(
        "--pos-direction-count",
        String(Math.max(formalModules.length, 1))
    );

    // 方向推进：一个模块一张卡，卡片里就是该模块还没做完的目标（目标只有一层，不再分本周/阶段）
    directionGrid.innerHTML = formalModules.map(module => {
        const goals = availableGoalsForModule(module.id).slice(0, 3);
        const rows = goals.length
            ? goals.map(goal => `
            <div class="pos-direction-row">
                <div>
                    <small>◎ 目标 ｜ ${escapeHtml(goalDeadlineLabel(goal))}</small>
                    <strong>${escapeHtml(goal.title)}</strong>
                </div>
                ${progressRing(goal)}
            </div>`).join("")
            : `
            <div class="pos-direction-row">
                <div>
                    <small>◎ 目标</small>
                    <strong>还没设目标</strong>
                </div>
                ${progressRing(null)}
            </div>`;

        return `
    <div class="pos-direction-card">

        <div class="pos-direction-name">
            <span>${moduleIconMarkup(module)} ${module.name}</span>
        </div>

        <div class="pos-direction-content">
${rows}
        </div>

    </div>
    `;
    }).join("");
}

// ===== WEEKLY SIGNAL =====

function renderWeeklySignal(signals) {
const {
    weekCompleted,
    weekTotal,
    executionRate,
    riskTasks,
    nextTask,
    keyModule
} = signals;

const signal = dv.container.querySelector("#pos-weekly-signal");

const weeklySummary = weekTotal === 0
    ? "本周尚无任务，可先确定一个重点方向。"
    : weekCompleted === weekTotal
        ? `本周 ${weekTotal} 个任务已全部完成，可以开始复盘并规划下一阶段。`
        : riskTasks.length > 0
            ? `本周完成率 ${executionRate}%，剩余 ${riskTasks.length} 个 P0 任务需要优先处理。`
            : executionRate >= 70
                ? `本周完成率 ${executionRate}%，整体推进稳定，可继续完成剩余任务。`
                : `本周完成率 ${executionRate}%，建议集中推进“${keyModule}”方向。`;

signal.innerHTML = `
    <div class="pos-weekly-metrics">
        <div><small>完成任务</small><strong>${weekCompleted} / ${weekTotal}</strong></div>
        <div><small>P0 待完成</small><strong>${riskTasks.length}</strong></div>
        <div><small>本周执行率</small><strong>${executionRate}%</strong></div>
    </div>
    <div class="pos-weekly-details">
        <div><small>重点方向</small><strong>${keyModule}</strong></div>
        <div><small>下一行动</small><strong>${nextTask ? cleanTaskText(nextTask.text) : "本周任务已完成"}</strong></div>
    </div>
    <div class="pos-weekly-summary">
        <small>本周总结</small>
        <strong>${weeklySummary}</strong>
    </div>
`;
}
// ===== AI REVIEW V1 =====

function renderAiReview(signals) {
const {
    weekCompleted,
    executionRate,
    riskTasks,
    nextTask,
    keyModule
} = signals;

const aiReview = dv.container.querySelector("#pos-ai-review");

const highlight =
    executionRate >= 70
        ? `本周执行率达到 ${executionRate}%，整体推进良好`
        : `本周已完成 ${weekCompleted} 个任务`;

const problem =
    riskTasks.length > 0
        ? `仍有 ${riskTasks.length} 个 P0 高优先级任务未完成`
        : "暂未发现明显高优先级积压";

const suggestion =
    nextTask
        ? `下一步优先完成：${cleanTaskText(nextTask.text)}`
        : "本周任务已基本完成，可开始复盘与规划";

aiReview.innerHTML = `
    <div class="review-success">
        <strong>本周亮点</strong>
        <p>${highlight}</p>
        <p>重点投入方向：${keyModule}</p>
    </div>

    <div class="review-warning">
        <strong>当前问题</strong>
        <p>${problem}</p>
    </div>

    <div class="review-info">
        <strong>下周建议</strong>
        <p>${suggestion}</p>
    </div>
`;
}
// ===== DAILY STREAK：每月一个 MD =====


function formatDateKey(date) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, 0),
        String(date.getDate()).padStart(2, 0)
    ].join("-");
}

function renderStreakKpi() {
    const completedTaskDates = new Set(
        allTasks
            .filter(task => task.completed)
            .map(task => getMeta(task.text, "date"))
            .filter(Boolean)
    );

    setKpi("已记录天数", `${completedTaskDates.size}天`);
}




// ===== MODULE NAVIGATION =====

dv.container.querySelectorAll(".pos-nav [data-page], .pos-nav [data-system-page]")
    .forEach(item => {

        item.addEventListener("click", async () => {

            const target = item.dataset.page || item.dataset.systemPage;

            await app.workspace.openLinkText(
                target,
                "",
                false
            );

        });

    });

hydrateRegistryIcons(dv.container);

// ===== 统计块统一渲染入口 =====
// 首次渲染走这里；之后每次任务写入完成再调一次，数字立即更新，
// 不必等 Dataview 的防抖刷新（当前配置 10 秒）重建整个页面。
// 每个区块单独兜错：任何一块渲染失败只影响它自己，不会把整页统计带崩。
async function refreshDashboardStats() {
    let signals;
    try {
        signals = computeSignals();
    } catch (error) {
        console.warn("Personal OS 统计计算失败：", error.message);
        return;
    }

    const steps = [
        ["KPI", () => renderKpis(signals)],
        ["方向推进", () => renderDirectionGrid()],
        // 目标进度就是任务算出来的：勾过任何一条任务，清单和小计都得跟着重算
        // （goalPanelReady 挡住首次刷新早于接线段的情况）
        ["目标清单", () => { if (goalPanelReady) renderGoalList(); }],
        ["目标关联下拉", () => { if (goalPanelReady) refreshGoalLinkOptions(); }],
        ["本周总览", () => renderWeeklySignal(signals)],
        ["AI 复盘", () => renderAiReview(signals)],
        ["本周七天", () => renderWeekStrip()],
        ["截止与逾期", () => renderDeadlines()],
        ["已记录天数", () => renderStreakKpi()],
        ["图标", () => hydrateRegistryIcons(dv.container)]
    ];
    for (const [label, step] of steps) {
        try {
            step();
        } catch (error) {
            console.warn(`Personal OS ${label} 渲染失败：`, error.message);
        }
    }
}

await refreshDashboardStats();
