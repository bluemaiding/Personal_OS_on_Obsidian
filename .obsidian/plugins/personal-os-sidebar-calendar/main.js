/*
 * Personal OS 侧栏日历
 * 在原版基础上接上了任务数据：
 *   - 每天格子显示当天未完成任务数（全部完成 / 有未完成 / 无任务 三态）
 *   - 点击某天 = 把工作台切到那天的焦点视图（通过 window.__posFocusDate 传递）
 *   - 监听 01 Tasks/ 的改动，防抖刷新
 * 数据只读 01 Tasks/YYYY-MM.md 里的 [date:: ] 元数据，不另存一份日程。
 */

const {
    Plugin,
    ItemView,
    getIconIds,
    setIcon
} = require("obsidian");

const VIEW_TYPE = "personal-os-sidebar-calendar";
const TASK_FOLDER = "01 Tasks";
const DASHBOARD_PATH = "00 Home/工作台";
const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];

class PersonalOsCalendarView extends ItemView {
    constructor(leaf) {
        super(leaf);
        const today = new Date();
        this.visibleMonth = new Date(today.getFullYear(), today.getMonth(), 1);
        this.elements = {};
        this.taskIndex = new Map();
    }

    getViewType() {
        return VIEW_TYPE;
    }

    getDisplayText() {
        return "Personal OS 日历";
    }

    getIcon() {
        return "calendar-days";
    }

    async onOpen() {
        this.contentEl.empty();
        this.contentEl.addClass("personal-os-calendar-view");
        this.renderStructure();
        this.updateClock();
        await this.refreshTasks();

        this.registerDomEvent(this.elements.days, "click", event => {
            const cell = event.target.closest("[data-date]");
            if (cell) this.openDate(cell.getAttribute("data-date"));
        });

        this.registerInterval(
            window.setInterval(() => this.updateClock(), 30000)
        );
    }

    renderStructure() {
        const root = this.contentEl.createDiv({ cls: "pos-sidebar-calendar" });

        const current = root.createDiv({ cls: "pos-sidebar-current" });
        this.elements.fullDate = current.createDiv({ cls: "pos-sidebar-full-date" });

        const clock = current.createDiv({ cls: "pos-sidebar-clock" });
        this.elements.time = clock.createDiv({ cls: "pos-sidebar-time" });
        this.elements.period = clock.createDiv({ cls: "pos-sidebar-period" });
        this.elements.week = current.createDiv({ cls: "pos-sidebar-week" });

        const divider = root.createDiv({ cls: "pos-sidebar-divider" });
        divider.setAttribute("aria-hidden", "true");

        const monthHeader = root.createDiv({ cls: "pos-sidebar-month-header" });
        this.elements.monthTitle = monthHeader.createEl("strong");

        const controls = monthHeader.createDiv({ cls: "pos-sidebar-month-controls" });
        const previous = controls.createEl("button", {
            cls: "pos-sidebar-month-button",
            text: "‹",
            attr: { type: "button", "aria-label": "上一个月" }
        });
        const next = controls.createEl("button", {
            cls: "pos-sidebar-month-button",
            text: "›",
            attr: { type: "button", "aria-label": "下一个月" }
        });

        this.registerDomEvent(previous, "click", () => this.changeMonth(-1));
        this.registerDomEvent(next, "click", () => this.changeMonth(1));

        const weekdays = root.createDiv({ cls: "pos-sidebar-weekdays" });
        for (const label of WEEKDAY_LABELS) {
            weekdays.createDiv({ text: label });
        }

        this.elements.days = root.createDiv({ cls: "pos-sidebar-days" });
        this.elements.legend = root.createDiv({ cls: "pos-sidebar-legend" });
    }

    // ---- 任务索引 ----

    async refreshTasks() {
        const files = this.app.vault.getMarkdownFiles()
            .filter(file => file.path.startsWith(`${TASK_FOLDER}/`))
            .filter(file => /^\d{4}-\d{2}\.md$/.test(file.name));

        const index = new Map();
        for (const file of files) {
            let text = "";
            try {
                text = await this.app.vault.cachedRead(file);
            } catch (error) {
                continue;
            }
            for (const line of text.split(/\r?\n/)) {
                const match = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
                if (!match) continue;
                const date = (match[2].match(/\[date::\s*([^\]]+)\]/) || [])[1];
                if (!date) continue;
                const key = date.trim();
                const record = index.get(key) ?? { total: 0, done: 0 };
                record.total += 1;
                if (match[1].toLowerCase() === "x") record.done += 1;
                index.set(key, record);
            }
        }

        this.taskIndex = index;
        this.renderMonth();
    }

    updateClock() {
        const now = new Date();
        const weekday = WEEKDAY_LABELS[now.getDay()];
        const hours = now.getHours();

        this.elements.fullDate.setText(
            `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日  ${weekday}`
        );
        this.elements.time.setText(
            `${String(hours).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
        );
        this.elements.period.setText(this.periodLabel(hours));
        this.elements.week.setText(`第${this.isoWeek(now)}周`);

        if (
            this.visibleMonth.getFullYear() === now.getFullYear()
            && this.visibleMonth.getMonth() === now.getMonth()
        ) {
            this.renderMonth();
        }
    }

    periodLabel(hours) {
        if (hours < 5) return "凌晨";
        if (hours < 9) return "早上";
        if (hours < 12) return "上午";
        if (hours < 14) return "中午";
        if (hours < 18) return "下午";
        return "晚上";
    }

    isoWeek(date) {
        const value = new Date(Date.UTC(
            date.getFullYear(),
            date.getMonth(),
            date.getDate()
        ));
        const day = value.getUTCDay() || 7;
        value.setUTCDate(value.getUTCDate() + 4 - day);
        const firstDay = new Date(Date.UTC(value.getUTCFullYear(), 0, 1));
        return Math.ceil((((value - firstDay) / 86400000) + 1) / 7);
    }

    changeMonth(offset) {
        this.visibleMonth = new Date(
            this.visibleMonth.getFullYear(),
            this.visibleMonth.getMonth() + offset,
            1
        );
        this.renderMonth();
    }

    renderMonth() {
        if (!this.elements.days || !this.elements.monthTitle) return;

        const today = new Date();
        const selected = window.__posFocusDate || this.dateKey(today);

        // 工作台切到了别的月份（例如点了上个月逾期的 DDL）→ 日历跟过去一次
        if (selected !== this.followedFocus) {
            this.followedFocus = selected;
            const fy = Number(selected.slice(0, 4));
            const fm = Number(selected.slice(5, 7)) - 1;
            const fd = Number(selected.slice(8, 10));
            const valid = /^\d{4}-\d{2}-\d{2}$/.test(selected)
                && Number.isFinite(fy) && fm >= 0 && fm <= 11 && fd >= 1;
            if (valid && (fy !== this.visibleMonth.getFullYear() || fm !== this.visibleMonth.getMonth())) {
                this.visibleMonth = new Date(fy, fm, 1);
            }
        }

        const year = this.visibleMonth.getFullYear();
        const month = this.visibleMonth.getMonth();
        const firstWeekday = new Date(year, month, 1).getDay();
        const dayCount = new Date(year, month + 1, 0).getDate();
        const cellCount = Math.ceil((firstWeekday + dayCount) / 7) * 7;

        this.elements.monthTitle.setText(`${year}年${month + 1}月`);
        this.elements.days.empty();

        for (let index = 0; index < cellCount; index += 1) {
            const dayNumber = index - firstWeekday + 1;
            if (dayNumber < 1 || dayNumber > dayCount) {
                this.elements.days.createDiv({ cls: "pos-sidebar-day is-empty" });
                continue;
            }

            const date = new Date(year, month, dayNumber);
            const key = this.dateKey(date);
            const record = this.taskIndex.get(key);
            const classes = ["pos-sidebar-day"];

            if (year === today.getFullYear() && month === today.getMonth() && dayNumber === today.getDate()) {
                classes.push("is-today");
            }
            if (key === selected) classes.push("is-selected");
            if (record) {
                classes.push("has-tasks");
                if (record.done >= record.total) classes.push("is-clear");
            }

            const day = this.elements.days.createDiv({
                cls: classes.join(" "),
                text: String(dayNumber),
                attr: { "data-date": key }
            });

            if (record) {
                const pending = record.total - record.done;
                day.createDiv({
                    cls: "pos-sidebar-day-badge",
                    text: pending > 0 ? String(pending) : "✓"
                });
                day.setAttribute(
                    "title",
                    `${key}：${record.done}/${record.total} 已完成`
                );
            } else {
                day.setAttribute("title", `${key}：没有任务`);
            }

            if (key === selected) {
                day.setAttribute("aria-current", "date");
            } else if (
                year === today.getFullYear()
                && month === today.getMonth()
                && dayNumber === today.getDate()
            ) {
                day.setAttribute("aria-current", "date");
            }
        }

        this.renderLegend();
    }

    renderLegend() {
        if (!this.elements.legend) return;
        this.elements.legend.empty();
        const items = [
            ["is-today-sample", "今天"],
            ["is-selected-sample", "工作台在看"],
            ["has-tasks-sample", "有未完成"],
            ["is-clear-sample", "全部完成"]
        ];
        for (const [cls, label] of items) {
            const item = this.elements.legend.createDiv({ cls: "pos-sidebar-legend-item" });
            item.createSpan({ cls: `pos-sidebar-legend-dot ${cls}` });
            item.createSpan({ text: label });
        }
    }

    dateKey(date) {
        return [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, "0"),
            String(date.getDate()).padStart(2, "0")
        ].join("-");
    }

    // 点击某天：把工作台切到那天的焦点视图
    async openDate(dateKey) {
        if (!dateKey) return;
        window.__posFocusDate = dateKey;

        const leaves = this.app.workspace.getLeavesOfType("markdown");
        const dashboard = leaves.find(leaf => leaf.view?.file?.path === `${DASHBOARD_PATH}.md`);

        if (dashboard) {
            await dashboard.rebuildView();
            this.app.workspace.revealLeaf(dashboard);
        } else {
            await this.app.workspace.openLinkText(DASHBOARD_PATH, "", false);
            const opened = this.app.workspace.getLeavesOfType("markdown")
                .find(leaf => leaf.view?.file?.path === `${DASHBOARD_PATH}.md`);
            await opened?.rebuildView();
        }

        this.renderMonth();
    }

    // 供插件在外部调用：数据变了就重画
    scheduleRefresh() {
        if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
        this.refreshTimer = window.setTimeout(() => {
            this.refreshTimer = null;
            this.refreshTasks();
        }, 250);
    }

    onUnload() {
        if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
    }
}

module.exports = class PersonalOsSidebarCalendarPlugin extends Plugin {
    async onload() {
        this.iconApi = {
            getIconIds: () => getIconIds(),
            setIcon: (element, iconId) => setIcon(element, iconId)
        };
        window.personalOsIconApi = this.iconApi;

        this.registerView(
            VIEW_TYPE,
            leaf => new PersonalOsCalendarView(leaf)
        );

        this.addRibbonIcon("calendar-days", "打开 Personal OS 日历", () => {
            this.activateCalendar();
        });

        this.addCommand({
            id: "open-personal-os-sidebar-calendar",
            name: "打开左侧 Personal OS 日历",
            callback: () => this.activateCalendar()
        });

        // 任务文件一改，日历跟着刷新
        this.registerEvent(
            this.app.vault.on("modify", file => {
                if (!file.path.startsWith("01 Tasks/")) return;
                this.eachView(view => view.scheduleRefresh());
            })
        );
        this.registerEvent(
            this.app.vault.on("delete", file => {
                if (!file.path.startsWith("01 Tasks/")) return;
                this.eachView(view => view.scheduleRefresh());
            })
        );

        // 工作台切换焦点日期时，日历同步"工作台在看"高亮
        this.registerEvent(
            this.app.workspace.on("personal-os:focus-date", () => {
                this.eachView(view => view.renderMonth());
            })
        );

        this.app.workspace.onLayoutReady(() => {
            this.activateCalendar();
        });
    }

    eachView(callback) {
        this.app.workspace.getLeavesOfType(VIEW_TYPE)
            .forEach(leaf => callback(leaf.view));
    }

    async activateCalendar() {
        let leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE);

        // 工作区恢复与插件启动存在竞态，可能留下多份日历实例，这里去重
        if (leaves.length > 1) {
            leaves.slice(1).forEach(leaf => leaf.detach());
            leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE);
        }

        let leaf = leaves[0];

        if (!leaf) {
            leaf = this.app.workspace.getLeftLeaf(true);
            if (!leaf) return;
            await leaf.setViewState({
                type: VIEW_TYPE,
                active: true
            });
            leaf.setPinned?.(true);
        }

        await this.app.workspace.revealLeaf(leaf);
    }

    onunload() {
        if (window.personalOsIconApi === this.iconApi) {
            delete window.personalOsIconApi;
        }
        this.app.workspace.detachLeavesOfType(VIEW_TYPE);
    }
};
