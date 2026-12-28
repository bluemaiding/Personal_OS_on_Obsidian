/*
 * Personal OS 课程同步
 *
 * 两件互相独立的事：
 *   1) 读课程列表：把知识库（另一个 Obsidian 库）《01 学校课程/本学期》下面的一层
 *      子文件夹当成课程，暴露成 window.personalOsCourses，给工作台的"课程"下拉用。
 *      只读目录名，不碰知识库里的任何内容。
 *   2) 写回任务：把带 [course:: 课程名] 的任务，按课程生成到那门课文件夹里的
 *      `PersonalOS 任务.md`。只覆盖首行带生成标记的文件；同名手写文件一律跳过并提示。
 *
 * 触发：01 Tasks/ 有改动就防抖同步；也可以 ribbon / 命令面板手动来一次。
 * 写的是外部库，所以全程用 Node fs，不走 app.vault（vault 只能看见当前库）。
 */

const { Plugin, PluginSettingTab, Setting, Notice } = require("obsidian");
const fs = require("fs");
const path = require("path");

const TASK_FOLDER = "01 Tasks";
const TASK_SERVICE_PATH = "99 System/Services/task-service.js";
const MODULE_REGISTRY = "99 System/Module Registry";
const MARKER = "<!-- personal-os:course-sync -->";
const BOARD_MARKER = "<!-- personal-os:mobile-board -->";
const GLOBAL_KEY = "personalOsCourses";
const SYNC_KEY = "personalOsCourseSync";

const DEFAULT_SETTINGS = {
    enabled: true,
    vaultDir: "", // 绝对路径，首次使用在设置里填；留空时插件跳过对外部库的读写
    courseRoot: "01 学校课程/本学期",
    fileName: "PersonalOS 任务.md",
    syncOnStartup: true,
    completedDays: 14,
    mobileFolder: "00 收件箱",
    boardFileName: "任务看板.md",
    inboxFileName: "手机速记.md",
    mobileBoard: true,
    importFromPhone: true,
    captureFolder: "00 收件箱",
    captureFileName: "随手记.md",
    dailyReminder: true,
    dailyAhead: 1,
    pruneCaptured: false,
    pruneHints: true,
    pruneQuietMinutes: 10,
    dailyTasks: "" // 格式：任务名 = 模块名，每行一条；留空则不生成每日提醒
};

function dateKey(date) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");
}

function isDateKey(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ""));
}

function daysFromToday(todayKey, dateText) {
    if (!isDateKey(dateText)) return Number.MAX_SAFE_INTEGER;
    const a = new Date(`${todayKey}T00:00:00`);
    const b = new Date(`${dateText}T00:00:00`);
    return Math.round((b - a) / 86400000);
}

function shiftDays(fromKey, days) {
    const date = new Date(`${fromKey}T00:00:00`);
    date.setDate(date.getDate() + days);
    return dateKey(date);
}

function metaOf(text, key) {
    const match = String(text ?? "").match(new RegExp(`\\[${key}::\\s*([^\\]]+)\\]`));
    return match ? match[1].trim() : "";
}

function titleOf(text) {
    return String(text ?? "")
        .replace(/\[[A-Za-z0-9_-]+::[^\]]*\]/g, "")
        .replace(/\s+✅\s+\d{4}-\d{2}-\d{2}\s*$/, "")
        .trim();
}

function normalizeDir(value) {
    return String(value ?? "").trim().replace(/[\\/]+$/, "").replace(/\\/g, "/");
}

// 中文时间：今天/明天/后天/大后天/周五/下周五/12号/10月12日/10/12/2026-10-12
const WEEKDAY_MAP = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };

function shiftDays(todayKey, days) {
    const date = new Date(`${todayKey}T00:00:00`);
    date.setDate(date.getDate() + days);
    return dateKey(date);
}

// 周一为一周之首：一=0 … 日=6
function weekdayIndex(target) {
    return (target + 6) % 7;
}

// 周五（今天就是周五 → 今天）、下周三（下周一 + 2）
function weekdayKey(target, todayKey, nextWeek) {
    const current = new Date(`${todayKey}T00:00:00`);
    const thisMonday = new Date(current);
    thisMonday.setDate(current.getDate() - weekdayIndex(current.getDay()));
    const date = new Date(thisMonday);
    date.setDate(thisMonday.getDate() + (nextWeek ? 7 : 0) + weekdayIndex(target));
    if (!nextWeek && dateKey(date) < todayKey) date.setDate(date.getDate() + 7);
    return dateKey(date);
}

// "12号"：本月 12 号；已经过去一周以上就顺延到下个月
function dayOfMonthKey(rawDay, todayKey) {
    const day = Number(rawDay);
    if (!Number.isFinite(day) || day < 1 || day > 31) return "";
    const year = Number(todayKey.slice(0, 4));
    const month = Number(todayKey.slice(5, 7));
    let candidate = new Date(year, month - 1, day);
    if (daysFromToday(todayKey, dateKey(candidate)) < -7) {
        candidate = new Date(year, month, day);
    }
    return dateKey(candidate);
}

// "10月12日" / "10月12号"
function monthAndDayKey(month, day, todayKey) {
    const year = Number(todayKey.slice(0, 4));
    let candidate = new Date(year, Number(month) - 1, Number(day));
    if (Number.isNaN(candidate.getTime())) return "";
    if (daysFromToday(todayKey, dateKey(candidate)) < -7) {
        candidate = new Date(year + 1, Number(month) - 1, Number(day));
    }
    return dateKey(candidate);
}

function parseChineseDate(text, todayKey) {
    // 每一档是一种"写法"，顺序就是可信度：中文词 > M月D日 > 号/日 > 带年份 > 光秃秃的 M/D 或 M-D。
    // 手机速记里数字很多（题号 2-11、卷号 22-23、页码 p88），所以每档都要把**所有**命中扫一遍，
    // 解析不出合法日期的那个跳过（旧写法撞到第一个就放弃，"检查22-23信号期中 10/13" 因此整条认不出日期）。
    const patterns = [
        { re: /(今天|今日)/g, pick: () => todayKey },
        { re: /(明天|明日)/g, pick: () => shiftDays(todayKey, 1) },
        { re: /(大后天)/g, pick: () => shiftDays(todayKey, 3) },
        { re: /(后天)/g, pick: () => shiftDays(todayKey, 2) },
        { re: /(下下周)([一二三四五六日天])/g, pick: m => weekdayKey(WEEKDAY_MAP[m[2]], todayKey, 2) },
        { re: /(下周|下个星期|下礼拜)([一二三四五六日天])/g, pick: m => weekdayKey(WEEKDAY_MAP[m[2]], todayKey, 1) },
        { re: /(?:这|本)?(?:周|星期|礼拜)([一二三四五六日天])/g, pick: m => weekdayKey(WEEKDAY_MAP[m[1]], todayKey, 0) },
        { re: /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g, pick: m => monthAndDayKey(m[1], m[2], todayKey) },
        { re: /(?<!\d)(\d{1,2})\s*[日号](?!\d)/g, pick: m => dayOfMonthKey(m[1], todayKey) },
        { re: /(\d{4})-(\d{2})-(\d{2})/g, pick: m => (isDateKey(m[0]) ? m[0] : "") },
        { re: /(?<!\d)(\d{1,2})[\/-](\d{1,2})(?!\d)/g, pick: m => normalizeMobileDate(m[0], todayKey) }
    ];
    const source = String(text ?? "");
    const candidates = [];
    patterns.forEach((item, order) => {
        for (const match of source.matchAll(item.re)) {
            const date = item.pick(match);
            if (!isDateKey(date)) continue;
            candidates.push({
                date,
                raw: match[0],
                order,
                position: match.index,
                distance: Math.abs(daysFromToday(todayKey, date))
            });
        }
    });
    if (!candidates.length) return { date: "", raw: "", same: [] };
    // 同档里挑离今天最近的："p88 2-11 某课 10/13" 里 2-11 得翻到明年才成立（差 119 天），
    // 10/13 只差 2 天，所以认 10/13；再同分取行里靠前的。
    candidates.sort((a, b) => a.order - b.order || a.distance - b.distance || a.position - b.position);
    const best = candidates[0];
    return {
        date: best.date,
        raw: best.raw,
        // 同一个日期的重复写法（"10/13 10月13日"、"今天…明天"）以后一起从标题里剔掉，
        // 但像 "2-11" 这种解析成别的日期的数字要留在标题里（那是题号）。
        same: candidates.filter(item => item.date === best.date).map(item => item.raw)
    };
}

function parseChinesePriority(text) {
    const urgent = String(text).match(/(紧急|加急|必须|马上|立刻|重要)/);
    if (urgent) return { priority: "P0", raw: urgent[0] };
    const lazy = String(text).match(/(不急|有空|回头|有时间|随便)/);
    if (lazy) return { priority: "P2", raw: lazy[0] };
    return { priority: "", raw: "" };
}

function isBulletLine(line) {
    return /^\s*([-*+])\s+(\[[ xX]\]\s+)?\S/.test(String(line ?? ""));
}

function isIgnoredFolder(name) {
    return !name || name.startsWith(".") || name.startsWith("_") || name.startsWith("00 ");
}

function simpleHash(text) {
    let hash = 5381;
    for (let index = 0; index < text.length; index += 1) {
        hash = ((hash << 5) + hash + text.charCodeAt(index)) >>> 0;
    }
    return hash.toString(36);
}

function shortDate(value) {
    return isDateKey(value) ? value.slice(5) : "未定";
}

// 手机上懒得写年份：10/12、10-12、2026-10-12 都认。只给月日的，
// 如果已经过去超过一周，就当成是明年的同一天。
function normalizeMobileDate(raw, todayKey) {
    if (isDateKey(raw)) return raw;
    const match = String(raw ?? "").match(/^(\d{1,2})[\/-](\d{1,2})$/);
    if (!match) return "";
    const year = Number(todayKey.slice(0, 4));
    const month = Number(match[1]);
    const day = Number(match[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return "";
    const candidate = new Date(year, month - 1, day);
    if (Number.isNaN(candidate.getTime())) return "";
    const key = dateKey(candidate);
    if (daysFromToday(todayKey, key) < -7) {
        return dateKey(new Date(year + 1, month - 1, day));
    }
    return key;
}

class CourseSyncPlugin extends Plugin {
    async onload() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadSettings());
        this.courses = [];
        // 分类名 → 模块（来自模块注册表的 subcategories）
        this.categoryMap = new Map();
        this.modulesByName = new Map();
        this.status = { lastSync: "", written: 0, skipped: 0, missing: 0, note: "还没同步过" };
        this.syncTimer = null;
        this.syncing = null;

        window[SYNC_KEY] = {
            plugin: this,
            sync: options => this.sync(options),
            refreshCourses: () => this.refreshCourses(),
            importFromPhone: () => this.runPhoneRound({ showNotice: true }),
            getCourses: () => this.courses.slice()
        };

        this.addRibbonIcon("refresh-cw", "Personal OS：立即同步课程任务", () => {
            this.sync({ showNotice: true }).catch(error => new Notice(`同步失败：${error.message}`));
        });

        this.addCommand({
            id: "sync-course-tasks",
            name: "立即同步课程任务",
            callback: () => this.sync({ showNotice: true }).catch(error => new Notice(`同步失败：${error.message}`))
        });

        this.addCommand({
            id: "reload-course-list",
            name: "重新读取课程列表",
            callback: async () => {
                const list = await this.refreshCourses();
                new Notice(list.length ? `课程列表已更新：${list.length} 门` : "没读到课程，检查设置里的路径");
            }
        });

        this.addCommand({
            id: "import-mobile-inbox",
            name: "同步手机随手记与看板",
            callback: () => this.runPhoneRound({ showNotice: true })
        });

        this.addCommand({
            id: "merge-duplicate-tasks",
            name: "合并同名同天的重复任务（保留最早一条）",
            callback: () => this.mergeDuplicates({ showNotice: true })
        });

        this.addSettingTab(new CourseSyncSettingTab(this.app, this));

        this.registerEvent(this.app.vault.on("modify", file => {
            if (file?.path?.startsWith(`${TASK_FOLDER}/`)) this.scheduleSync();
        }));
        this.registerEvent(this.app.vault.on("create", file => {
            if (file?.path?.startsWith(`${TASK_FOLDER}/`)) this.scheduleSync();
        }));
        this.registerEvent(this.app.vault.on("delete", file => {
            if (file?.path?.startsWith(`${TASK_FOLDER}/`)) this.scheduleSync();
        }));
        // 工作台/任务面板写完任务后也会主动喊一声，省掉一次落盘事件的空等
        this.registerEvent(this.app.workspace.on("personal-os:tasks-changed", () => this.scheduleSync()));

        // 随手记与看板都在另一个库里，vault 事件看不见，只能定时看一眼
        this.registerInterval(window.setInterval(() => {
            this.runPhoneRound().catch(error => console.warn("Personal OS：手机轮询异常", error));
        }, 30000));

        this.app.workspace.onLayoutReady(() => {
            this.refreshCourses().then(async () => {
                await this.runPhoneRound().catch(() => undefined);
                if (this.settings.syncOnStartup) {
                    this.sync({ reason: "startup" }).catch(error => console.warn("Personal OS 课程同步失败：", error));
                }
            });
        });
    }

    onunload() {
        if (this.syncTimer) window.clearTimeout(this.syncTimer);
        delete window[SYNC_KEY];
        delete window[GLOBAL_KEY];
    }

    async loadSettings() {
        const raw = (await this.loadData()) ?? {};
        // 兼容早期把设置直接平铺在 data.json 里的写法
        const stored = raw.settings ?? raw;
        this.state = {
            // 先把存下来的整份带上（captureLog / dailyRunDate 都靠它跨重启活着），
            // 再补设置和台账这两个必有字段
            ...raw,
            settings: Object.assign({}, DEFAULT_SETTINGS, stored),
            imported: raw.imported ?? {}
        };
        // 手机打勾回写那条链路已经拆了（看板改成只给手机看），顺手把遗留状态清掉
        delete this.state.boardStates;
        this.settings = this.state.settings;
    }

    async saveSettings() {
        this.state = this.state ?? { imported: {} };
        this.state.settings = this.settings;
        this.state.imported = this.state.imported ?? {};
        await this.saveData(this.state);
    }

    // 必须是绝对路径：留空或相对路径会解析到 Obsidian 的工作目录（= 当前库根目录），
    // 之前就因此把看板写进了 Personal OS 的 01 Tasks
    absoluteBase() {
        const dir = normalizeDir(this.settings.vaultDir);
        if (/^[a-zA-Z]:[\\/]/.test(dir) || dir.startsWith("/")) return dir;
        console.warn("Personal OS：知识库路径为空或不是绝对路径，已跳过对外部库的读写");
        return "";
    }

    courseRootDir() {
        const dir = this.absoluteBase();
        if (!dir) return "";
        const root = String(this.settings.courseRoot ?? "").trim().replace(/^[/\\]+/, "");
        return root ? `${dir}/${root}`.replace(/\/+/g, "/") : dir;
    }

    // ===== 课程列表 =====

    async refreshCourses() {
        const dir = this.courseRootDir();
        let list = [];
        try {
            list = fs.readdirSync(dir, { withFileTypes: true })
                .filter(entry => entry.isDirectory())
                .map(entry => entry.name)
                .filter(name => !isIgnoredFolder(name))
                .sort((a, b) => a.localeCompare(b, "zh-CN"));
        } catch (error) {
            console.warn(`Personal OS 读不到课程目录 ${dir}：`, error.message);
            list = [];
        }
        this.courses = list;
        window[GLOBAL_KEY] = {
            list: list.slice(),
            dir,
            root: dir,
            updatedAt: new Date().toISOString()
        };
        // 课程和模块分类一起刷新，手机速记解析时都要用
        await this.refreshCategoryMap();
        return list;
    }

    // ===== 任务读取 =====

    async readTasks() {
        const files = this.app.vault.getMarkdownFiles()
            .filter(file => file.path.startsWith(`${TASK_FOLDER}/`))
            .filter(file => /^\d{4}-\d{2}\.md$/.test(file.name))
            .sort((a, b) => a.path.localeCompare(b.path));
        const tasks = [];
        for (const file of files) {
            const content = await this.app.vault.cachedRead(file);
            for (const line of content.split(/\r?\n/)) {
                const match = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
                if (!match) continue;
                const text = match[2].trim();
                tasks.push({
                    task_id: metaOf(text, "task_id"),
                    course: metaOf(text, "course"),
                    title: titleOf(text),
                    date: metaOf(text, "date"),
                    priority: metaOf(text, "priority") || "P2",
                    module: metaOf(text, "module"),
                    module_id: metaOf(text, "module_id"),
                    kind: metaOf(text, "kind"),
                    completed: match[1].toLowerCase() === "x"
                });
            }
        }
        return tasks;
    }

    // ===== 生成课程任务页 =====

    renderDoc(course, tasks, now) {
        const today = dateKey(now || new Date());
        const keepDoneFrom = (() => {
            const days = Math.max(0, Number(this.settings.completedDays) || 0);
            const date = new Date(`${today}T00:00:00`);
            date.setDate(date.getDate() - days);
            return dateKey(date);
        })();

        const buckets = { overdue: [], today: [], week: [], month: [], later: [], done: [] };
        for (const task of tasks) {
            if (task.completed) {
                if (!isDateKey(task.date) || task.date >= keepDoneFrom) buckets.done.push(task);
                continue;
            }
            const delta = daysFromToday(today, task.date);
            if (delta < 0) buckets.overdue.push(task);
            else if (delta === 0) buckets.today.push(task);
            else if (delta <= 7) buckets.week.push(task);
            else if (delta <= 30) buckets.month.push(task);
            else buckets.later.push(task);
        }

        const byDate = (a, b) => Number(a.kind === "daily") - Number(b.kind === "daily")
            || String(a.date).localeCompare(String(b.date))
            || a.priority.localeCompare(b.priority)
            || a.title.localeCompare(b.title, "zh-CN");
        for (const list of Object.values(buckets)) list.sort(byDate);

        const stamp = now || new Date();
        const time = `${String(stamp.getHours()).padStart(2, "0")}:${String(stamp.getMinutes()).padStart(2, "0")}`;
        let any = false;
        const lines = [
            MARKER,
            "---",
            `course: ${course}`,
            "source: Personal OS",
            `updated: ${today} ${time}`,
            "---",
            "",
            `# ${course} ｜ 任务`,
            "",
            "> 本页由 Personal OS 自动生成，改任务请去 Personal OS 的工作台或 `01 Tasks`；手改这里的内容会被覆盖。",
            ""
        ];

        const section = (title, list, checked) => {
            if (!list.length) return;
            any = true;
            lines.push(`## ${title}（${list.length}）`, "");
            for (const task of list) {
                const when = isDateKey(task.date) ? task.date : "未定";
                lines.push(`- [${checked ? "x" : " "}] **${task.priority}** ${task.title} ｜ ${when}`);
            }
            lines.push("");
        };

        section("逾期", buckets.overdue, false);
        section("今天", buckets.today, false);
        section("未来 7 天", buckets.week, false);
        section("未来 8-30 天", buckets.month, false);
        section("更往后", buckets.later, false);
        section("最近完成", buckets.done, true);

        if (!any) lines.push("当前没有挂在这门课上的任务。", "");
        if (lines.at(-1) === "") lines.pop();
        return `${lines.join("\n")}\n`;
    }

    // 手机端/Syncthing 有时会把首行的生成标记弄掉（现场：任务看板.md 被剥成以空行开头），
    // 那样插件就永远不敢再覆盖它，看板一直停在被弄坏的那一刻。所以标记或 `source: Personal OS`
    // 只要还在开头十行里，就认定这文件是我们生成的（写回时顺手把头两行补正）；
    // 真是他自己建的同名文件（两样都没有）依然不动。
    ownsGenerated(content, marker) {
        const head = String(content ?? "").split(/\r?\n/).slice(0, 10);
        return head.some(line => line.trim() === marker)
            || head.some(line => /^source:\s*Personal OS$/i.test(line.trim()));
    }

    // 比内容时把 `updated:` 那行剔掉，避免每轮同步都判定成"有变化"
    bodyForCompare(content) {
        return String(content ?? "").split(/\r?\n/)
            .filter(line => !/^updated:\s/.test(line))
            .join("\n");
    }

    async sync(options = {}) {
        if (!this.settings.enabled) {
            if (options.showNotice) new Notice("课程同步已关闭（设置里可以打开）");
            return this.status;
        }
        if (this.syncing) return this.syncing;

        this.syncing = (async () => {
            try {
                if (!this.courses.length) await this.refreshCourses();
                const tasks = await this.readTasks();
                const now = new Date();
                const byCourse = new Map();
                const categoryOnly = new Set();
                for (const task of tasks.filter(item => item.course)) {
                    // [course::] 现在也存模块内的小分类（EE科研、阅读…）。
                    // 只有名字真在课程列表里的才往知识库那门课写，其它不参与写回，也不算"未知课程"。
                    if (!this.courses.includes(task.course)) {
                        categoryOnly.add(task.course);
                        continue;
                    }
                    if (!byCourse.has(task.course)) byCourse.set(task.course, []);
                    byCourse.get(task.course).push(task);
                }
                await this.writeMobileBoard(tasks, now);
                // 记下看板是哪一天的：跨天时哪怕没别的变动也要重画一次
                if (this.state && this.state.boardDate !== dateKey(now)) {
                    this.state.boardDate = dateKey(now);
                    await this.saveData(this.state);
                }

                let written = 0;
                let skipped = 0;
                let missing = 0;
                const skippedNames = [];

                for (const course of this.courses) {
                    const dir = `${this.courseRootDir()}/${course}`;
                    if (!fs.existsSync(dir)) {
                        missing += 1;
                        continue;
                    }
                    const file = `${dir}/${this.settings.fileName}`;
                    const courseTasks = byCourse.get(course) ?? [];
                    const exists = fs.existsSync(file);
                    // 没任务也没文件：不创建，免得给每门课都塞一页空表
                    if (!exists && !courseTasks.length) continue;
                    const body = this.renderDoc(course, courseTasks, now);
                    if (exists) {
                        let current = "";
                        try {
                            current = await fs.promises.readFile(file, "utf8");
                        } catch (error) {
                            skipped += 1;
                            continue;
                        }
                        if (!this.ownsGenerated(current, MARKER)) {
                            skipped += 1;
                            skippedNames.push(course);
                            continue;
                        }
                        if (this.bodyForCompare(current) === this.bodyForCompare(body)) continue;
                    }
                    const tmp = `${file}.tmp`;
                    await fs.promises.writeFile(tmp, body, "utf8");
                    await fs.promises.rename(tmp, file);
                    written += 1;
                }

                const unknown = [];
                this.status = {
                    lastSync: `${dateKey(now)} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`,
                    written,
                    skipped,
                    missing,
                    tasks: tasks.length,
                    unknown,
                    skippedNames,
                    categories: [...categoryOnly],
                    note: `写回 ${written} 门 · 跳过 ${skipped} 门 · 缺文件夹 ${missing} 门`
                        + (categoryOnly.size ? ` · 模块分类 ${categoryOnly.size} 个不写回课程页` : "")
                };
                if (options.showNotice) {
                    const extra = unknown.length ? `｜${unknown.join("、")} 不在课程列表里` : "";
                    new Notice(`Personal OS：${this.status.note}${extra}`);
                }
                if (skippedNames.length) {
                    console.warn("Personal OS 课程同步：这些课程下已有同名手写文件，未覆盖：", skippedNames);
                }
                return this.status;
            } finally {
                this.syncing = null;
            }
        })();

        return this.syncing;
    }

    // ===== 手机看板（Personal OS → 知识库，手机上看不改） =====

    mobileDir() {
        const dir = this.absoluteBase();
        if (!dir) return "";
        const folder = String(this.settings.mobileFolder ?? "").trim().replace(/^[/\\]+|[/\\]+$/g, "");
        return `${dir}/${folder}`.replace(/\/+/g, "/");
    }

    renderBoard(tasks, now, hints = []) {
        const today = dateKey(now);
        const buckets = { overdue: [], today: [], week: [], month: [], later: [], doneToday: [] };
        for (const task of tasks) {
            if (task.completed) {
                if (task.date === today) buckets.doneToday.push(task);
                continue;
            }
            const delta = daysFromToday(today, task.date);
            if (delta < 0) buckets.overdue.push(task);
            else if (delta === 0) buckets.today.push(task);
            else if (delta <= 7) buckets.week.push(task);
            else if (delta <= 30) buckets.month.push(task);
            else buckets.later.push(task);
        }
        const byDate = (a, b) => Number(a.kind === "daily") - Number(b.kind === "daily")
            || String(a.date).localeCompare(String(b.date))
            || a.priority.localeCompare(b.priority)
            || a.title.localeCompare(b.title, "zh-CN");
        for (const list of Object.values(buckets)) list.sort(byDate);

        const openCount = buckets.overdue.length + buckets.today.length
            + buckets.week.length + buckets.month.length + buckets.later.length;
        const lines = [
            BOARD_MARKER,
            "---",
            "source: Personal OS",
            `updated: ${today} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
            "---",
            "",
            "# 任务看板",
            "",
            `> 待办 ${openCount} 条 ｜ 逾期 ${buckets.overdue.length} ｜ 今天 ${buckets.today.length} ｜ 七天内 ${buckets.week.length} ｜ 30 天内 ${buckets.month.length} ｜ 今天已完成 ${buckets.doneToday.length}`,
            ">",
            "> 这一页只由电脑生成，手机上**只看不改**：改了下一轮会被覆盖，还会和电脑撞出冲突副本。",
            "> 要加任务就写在随手记里（一行一条）；要勾完成，回电脑上点。",
            `> 要加任务就写在 \`${this.settings.captureFolder}/${this.settings.captureFileName}\` 里，一行一条（以 - 开头即可）。`,
            ""
        ];

        const section = (title, list, checked) => {
            if (!list.length) return;
            lines.push(`## ${title}（${list.length}）`, "");
            for (const task of list) {
                let tag = task.course || task.module || "";
                // 任务名和分类撞词时（"日记 ｜ 日记"）换成模块名，别在手机上看着重复
                if (tag && tag === task.title) tag = task.course ? (task.module || "") : "";
                // 用不可点的方块符号而不是 `- [ ]`：手机上点不到勾，这个文件就永远是"只有电脑写"
                lines.push(`- ${checked ? "☑" : "☐"} **${task.priority}** ${task.title}${tag ? ` ｜ ${tag}` : ""} ｜ ${shortDate(task.date)}`);
            }
            lines.push("");
        };

        section("逾期", buckets.overdue, false);
        section("今天", buckets.today, false);
        section("未来 7 天", buckets.week, false);
        section("未来 8-30 天", buckets.month, false);
        section("更往后", buckets.later, false);
        section("今天已完成", buckets.doneToday, true);

        const log = (this.state?.captureLog ?? []).slice(-5).reverse();
        if (log.length) {
            lines.push("## 最近从随手记收进来的（电脑已确认）", "");
            for (const item of log) {
                const guess = [item.date, item.priority, item.course].filter(Boolean).join(" / ");
                lines.push(`- ${item.at} ｜ ${item.title} → ${guess}${item.matched ? `（时间取自"${item.matched}"）` : ""}`);
            }
            lines.push("");
        }

        // 电脑端不再改随手记（那是"手机写、电脑读"的文件，两端都写必然产冲突副本），
        // 所以这里列出"已经做完、可以在手机上删掉"的行，由你在手机上一次性清理。
        if (hints.length) {
            lines.push("## 可以在手机上删掉的行（电脑这边已经做完了）", "");
            for (const hint of hints) lines.push(hint);
            lines.push("");
        }

        if (lines.at(-1) === "") lines.pop();
        return `${lines.join("\n")}\n`;
    }

    // 随手记里哪些行对应的任务已经勾掉了：按"解析出来的标题（+日期）"去任务库对一次。
    // 宁可少提示也别误伤：对不上任务、或还有没做完的，都不列出来。
    prunableCaptureLines(tasks) {
        if (this.settings.pruneHints === false) return [];
        const out = [];
        const seen = new Set();
        const today = dateKey(new Date());
        for (const path of this.captureSources()) {
            let content = "";
            try { content = fs.readFileSync(path, "utf8"); } catch (error) { continue; }
            let inFence = false;
            for (const raw of content.split(/\r?\n/)) {
                if (/^\s*(```|~~~)/.test(raw)) { inFence = !inFence; continue; }
                if (inFence) continue;
                const text = raw.trim();
                if (!text || seen.has(text)) continue;
                const parsed = this.parseMobileLine(raw, this.courses, today);
                if (!parsed || parsed.completed) continue;
                const matches = tasks.filter(task => task.title === parsed.title
                    && (!isDateKey(parsed.date) || !isDateKey(task.date) || task.date === parsed.date));
                if (!matches.length || matches.some(task => !task.completed)) continue;
                seen.add(text);
                out.push(`> ${text}`);
            }
        }
        return out.slice(0, 20);
    }

    inboxTemplate() {
        return [
            BOARD_MARKER.replace("mobile-board", "mobile-capture"),
            "",
            "# 随手记",
            "",
            "**以 `- ` 开头的一行 = 一条任务**，会被电脑上的 Personal OS 收进任务库（半分钟以内）。",
            "不带 `- ` 的普通段落不会被收，可以放心当备忘、贴链接。",
            "在 Obsidian 里回车会自动续上 `- `，所以手机上只要一行一条打字就行。",
            "",
            "可选的写法（都不写就是今天、P1、学校模块）：",
            "",
            "```text",
            "- 买焊锡",
            `- ${this.courses[0] ?? "某门课"}第三章 10/12`,
            `- 作业 紧急 10月12日 ${this.courses[1] ?? this.courses[0] ?? "某门课"}`,
            `- 交实验报告 下周五 ${this.courses[2] ?? "某门课"}`,
            "- [ ] 复选框写法也认，勾上就按已完成入库",
            "```",
            "",
            "• 时间：`今天 明天 后天 大后天 周五 下周三 12号 10月12日 10/12 2026-10-12`",
            "• 优先级：`紧急 重要 加急 必须 马上 → P0`，`不急 有空 回头 随便 → P2`，或直接写 `P0/P1/P2`",
            `• 写课程名（${this.courses.join("、") || "课程目录里的课名"}）自动挂到那门课；写分类名会按模块注册表归到对应模块并打上分类`,
            "• 入库后这行先留着；等这条任务在电脑上被勾掉或删掉，这一行会自动消失（只删插件记过的行，别的不动）",
            "• 同一句话重复写不会重复入库；但改过日期就算新任务（去重按解析结果，不按字面）",
            `• 电脑把每条的理解结果写在 \`${this.settings.mobileFolder}/${this.settings.boardFileName}\` 底部，觉得不对回电脑上改一下就行`,
            ""
        ].join("\n");
    }

    async writeMobileBoard(tasks, now) {
        if (!this.settings.mobileBoard) return;
        const dir = this.mobileDir();
        if (!dir) return;
        try {
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        } catch (error) {
            console.warn("Personal OS：建手机看板目录失败", error.message);
            return;
        }

        // 随手记只在"没有或空着"的时候补一份说明，绝不覆盖已有内容
        const capture = this.capturePath();
        try {
            const empty = !fs.existsSync(capture) || fs.statSync(capture).size === 0;
            if (empty) {
                const captureDir = capture.slice(0, capture.lastIndexOf("/"));
                if (!fs.existsSync(captureDir)) fs.mkdirSync(captureDir, { recursive: true });
                await fs.promises.writeFile(capture, this.inboxTemplate(), "utf8");
            }
        } catch (error) {
            console.warn("Personal OS：初始化随手记失败", error.message);
        }

        const file = `${dir}/${this.settings.boardFileName}`;
        const body = this.renderBoard(tasks, now, this.prunableCaptureLines(tasks));
        if (fs.existsSync(file)) {
            let current = "";
            try {
                current = await fs.promises.readFile(file, "utf8");
            } catch (error) {
                return;
            }
            if (!this.ownsGenerated(current, BOARD_MARKER)) return;
            if (this.bodyForCompare(current) === this.bodyForCompare(body)) return;
        }
        try {
            await fs.promises.writeFile(`${file}.tmp`, body, "utf8");
            await fs.promises.rename(`${file}.tmp`, file);
            this.lastBoardApply = `${dateKey(now ?? new Date())} ${String((now ?? new Date()).getHours()).padStart(2, "0")}:${String((now ?? new Date()).getMinutes()).padStart(2, "0")}`;
        } catch (error) {
            console.warn("Personal OS：写手机看板失败", error.message);
        }
    }

    // ===== 手机速记 → Personal OS 任务 =====

    // 采集行：以 - / * / + 开头就算一条任务，方括号可写可不写（手机上回车会自动续 "- "）
    parseMobileLine(line, courses, today) {
        const source = String(line ?? "");
        if (!isBulletLine(source)) return null;
        const completed = /^\s*[-*+]\s+\[[xX]\]/.test(source);
        let text = source.replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/, "").trim();
        if (!text || text.length < 2) return null;

        let priority = "";
        // P0/P1/P2 大小写都认（手机上很容易打成 p1）
        const explicit = text.match(/(^|\s)([Pp][0-2])(?=\s|$)/);
        if (explicit) {
            priority = explicit[2].toUpperCase();
            text = text.replace(explicit[0], " ").trim();
        } else {
            const chinese = parseChinesePriority(text);
            priority = chinese.priority;
            if (chinese.raw) text = text.replace(chinese.raw, " ").trim();
        }

        const parsedDate = parseChineseDate(text, today);
        // 只剔掉"同一个日期的各种写法"；解析成别的日期的数字（题号 2-11）留在标题里
        for (const raw of parsedDate.same ?? (parsedDate.raw ? [parsedDate.raw] : [])) {
            if (!raw || !text.includes(raw)) continue;
            text = text.split(raw).join(" ").replace(/\s+/g, " ").trim();
        }

        // 名字命中"课程"或"模块小分类"都算挂上了标签：
        // 课程 → 归学校模块；分类（EE科研/阅读/学生干部…）→ 归它自己的模块
        let course = "";
        let tagModule = null;
        const names = [...new Set([...courses, ...(this.categoryMap?.keys() ?? [])])]
            .filter(Boolean)
            .sort((a, b) => b.length - a.length);
        for (const name of names) {
            if (text.includes(name)) {
                course = name;
                tagModule = this.categoryMap?.get(name) ?? null;
                text = text.split(name).join("").trim();
                break;
            }
        }
        // 顺手把模块名本身去掉，并且认它当模块（"… 10/13 自我提升" 就该归 自我提升）
        for (const moduleName of this.moduleNames ?? []) {
            if (!text.includes(moduleName)) continue;
            const owner = this.modulesByName?.get(moduleName);
            if (owner && !tagModule) tagModule = owner;
            text = text.split(moduleName).join("").trim();
        }
        // 标签把整行吃光了（例如就写了一个"日记"）：那这个词既是任务名也是分类，别把标题弄空
        let title = text.replace(/\s{2,}/g, " ").replace(/[，,、;；:：\s]+$/, "").trim();
        if (!title && course) title = course;
        if (!title) return null;
        return {
            // 按"解析结果"去重，不是按原文 —— 否则今天写「游泳 明天」、明天再写一遍
            // 同样的字会被当成重复而漏掉（解析出来的日期其实不一样）
            key: simpleHash([title, parsedDate.date || today, priority || "P1", course].join("|")),
            line: String(line).trim(),
            title,
            date: parsedDate.date || today,
            priority: priority || "P1",
            course,
            // 命中分类时要换成分类所属的模块；命中课程或什么都没写就归学校模块
            module_id: tagModule?.id ?? "",
            module_name: tagModule?.name ?? "",
            completed,
            matched: parsedDate.raw || ""
        };
    }

    async loadTaskService() {
        if (this.taskService) return this.taskService;
        const source = await this.app.vault.adapter.read(TASK_SERVICE_PATH);
        this.taskService = new Function(`return ${source}`)()(this.app);
        return this.taskService;
    }

    // 台账值：{ task_id, line, title, date }；老数据是纯 task_id 字符串，读到时补形
    ledgerRecord(value) {
        if (typeof value === "string") return { task_id: value, line: "", title: "", date: "" };
        const record = value ?? {};
        return { task_id: record.task_id ?? "", line: record.line ?? "", title: record.title ?? "", date: record.date ?? "" };
    }

    // 入库记录里的标题可能带着当时没剥干净的模块名/课程名（"代码学习 学校模块"），
    // 而现在解析出来的标题是剥掉的（"代码学习"）。两种写法都要能当线索。
    titleVariants(title) {
        const out = new Set([title]);
        for (const name of [...(this.moduleNames ?? []), ...this.courses]) {
            if (!name || !name.includes(title) && !title.includes(name)) continue;
            const trimmed = title.split(name).join(" ").replace(/\s+/g, " ").trim();
            if (trimmed.length >= 2) out.add(trimmed);
        }
        return [...out];
    }

    // 那行里有没有提到这个日期：完整日期、10/12、10-12、10月12日、12号 都算
    dateMentioned(text, key) {
        if (!isDateKey(key)) return false;
        const source = String(text ?? "");
        if (source.includes(key)) return true;
        const [month, day] = key.split("-").slice(1).map(Number);
        const forms = [`${month}/${day}`, `${month}-${day}`, `${month}月${day}日`, `${month}月${day}号`, `${day}日`, `${day}号`];
        return forms.some(form => new RegExp(`(^|[\\s　])${form.replace(/[-/]/g, "\\$&")}(?=$|[\\s　])`).test(source));
    }

    capturePath() {
        const dir = this.absoluteBase();
        if (!dir) return "";
        const folder = String(this.settings.captureFolder ?? "").trim().replace(/^[/\\]+|[/\\]+$/g, "");
        const name = String(this.settings.captureFileName ?? "").trim() || DEFAULT_SETTINGS.captureFileName;
        return `${dir}/${folder}/${name}`.replace(/\/+/g, "/");
    }

    // 随手记本体 + 它的 .sync-conflict-* 副本。
    // 两端同时改过同一个文件时 Syncthing 会把输的那份存成冲突副本、正文只留赢的，
    // 手机上写的内容就可能卡在副本里 —— 所以这里连副本一起读，保证一条都不落。
    captureSources() {
        const inbox = this.capturePath();
        if (!inbox) return [];
        const dir = inbox.slice(0, inbox.lastIndexOf("/"));
        const base = inbox.slice(inbox.lastIndexOf("/") + 1).replace(/\.md$/, "");
        const sources = [inbox];
        try {
            for (const entry of fs.readdirSync(dir)) {
                if (entry === base || !entry.startsWith(base + ".sync-conflict")) continue;
                if (!entry.endsWith(".md")) continue;
                sources.push(`${dir}/${entry}`);
            }
        } catch (error) { /* 读不到目录就用本体 */ }
        return sources;
    }

    async importFromPhone(options = {}) {
        if (!this.settings.importFromPhone) return { imported: 0, skipped: 0 };
        const inbox = this.capturePath();
        if (!inbox || !fs.existsSync(inbox)) return { imported: 0, skipped: 0 };

        let content = "";
        try {
            for (const file of this.captureSources()) {
                try { content += `${await fs.promises.readFile(file, "utf8")}\n`; } catch (error) { /* 这个文件读不到就跳过 */ }
            }
        } catch (error) {
            return { imported: 0, skipped: 0 };
        }

        this.state = this.state ?? { settings: this.settings, imported: {} };
        const seen = this.state.imported ?? (this.state.imported = {});
        const today = dateKey(new Date());
        // 台账里记过的原文行：这一层不依赖解析键，所以以后改解析规则/换键也不会把同一行再收一遍
        const knownLines = new Set(Object.values(seen).map(value => this.ledgerRecord(value).line).filter(Boolean));
        const drafts = [];
        let skipped = 0;
        let inFence = false;
        for (const line of content.split(/\r?\n/)) {
            // 代码块里的例子不算任务，只有真正写在块外的一行才会入库
            if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
            if (inFence) continue;
            const parsed = this.parseMobileLine(line, this.courses, today);
            if (!parsed) continue;
            if (seen[parsed.key] || knownLines.has(parsed.line)) { skipped += 1; continue; }
            drafts.push(parsed);
        }
        if (!drafts.length) return { imported: 0, skipped };

        let school;
        try {
            school = await this.schoolModule();
        } catch (error) {
            console.warn("Personal OS：读模块失败，按学校模块归置", error.message);
            school = { id: "temporary", name: "学习" };
        }
        // 命中"分类"的行归到分类所属模块，其余仍归学校模块
        const resolveModule = draft => (draft.module_id
            ? { id: draft.module_id, name: draft.module_name }
            : { id: school.id, name: school.name });

        // 第二道防重：直接问任务库"同名同一天有了吗"（同名同天但不同模块算两件事）。
        // 台账键换过算法（按原文 → 按解析结果），老键对新键对不上时，光靠台账会重复建任务。
        try {
            const existing = new Set((await this.readTasks())
                .map(task => `${task.title}|${task.date}|${task.module_id}`));
            const fresh = drafts.filter(draft => {
                const module = resolveModule(draft);
                return !existing.has(`${draft.title}|${draft.date}|${module.id}`);
            });
            skipped += drafts.length - fresh.length;
            drafts.length = 0;
            drafts.push(...fresh);
        } catch (error) {
            console.warn("Personal OS：任务库查重失败，只按台账判断", error.message);
        }
        if (!drafts.length) return { imported: 0, skipped };

        try {
            const service = await this.loadTaskService();
            const created = await service.batchCreate(drafts.map(draft => {
                const module = resolveModule(draft);
                return {
                    title: draft.title,
                    date: draft.date,
                    priority: draft.priority,
                    course: draft.course,
                    completed: draft.completed,
                    module_id: module.id,
                    module: module.name
                };
            }));
            // 台账值：{ task_id, line, title, date }（老数据是纯 task_id 字符串，读到时会兼容）
            created.forEach((task, index) => {
                const draft = drafts[index];
                seen[drafts[index].key] = {
                    task_id: task.task_id,
                    line: draft.line,
                    title: draft.title,
                    date: draft.date
                };
            });
            const log = this.state.captureLog ?? (this.state.captureLog = []);
            created.forEach((task, index) => {
                const draft = drafts[index];
                log.push({
                    at: `${today} ${String(new Date().getHours()).padStart(2, "0")}:${String(new Date().getMinutes()).padStart(2, "0")}`,
                    title: draft.title,
                    date: draft.date,
                    priority: draft.priority,
                    course: draft.course,
                    matched: draft.matched,
                    task_id: task.task_id
                });
            });
            // 这份日志不只是给手机看的最近 5 条：它同时是"台账丢条目时"删行的备用线索，
            // 所以留长一点（12 条会把几周前的入库记录挤掉，曾有过任务行因此永远删不掉）
            if (log.length > 200) this.state.captureLog = log.slice(-200);
            const keys = Object.keys(seen);
            if (keys.length > 800) {
                for (const key of keys.slice(0, keys.length - 800)) delete seen[key];
            }
            await this.saveData(this.state);
            this.lastImport = `${today} ${String(new Date().getHours()).padStart(2, "0")}:${String(new Date().getMinutes()).padStart(2, "0")}`;
            if (options.showNotice) new Notice(`Personal OS：已从手机速记导入 ${created.length} 条任务`);
            this.scheduleSync(400);
            return { imported: created.length, skipped };
        } catch (error) {
            console.warn("Personal OS：导入手机速记失败", error.message);
            if (options.showNotice) new Notice(`导入失败：${error.message}`);
            return { imported: 0, skipped, error: error.message };
        }
    }

    async moduleCatalog() {
        const files = this.app.vault.getMarkdownFiles()
            .filter(file => file.path.startsWith(`${MODULE_REGISTRY}/`));
        const out = [];
        for (const file of files) {
            const content = await this.app.vault.cachedRead(file);
            const id = content.match(/^\s*id:\s*(.+)$/m)?.[1]?.trim();
            const name = content.match(/^\s*name:\s*(.+)$/m)?.[1]?.trim();
            if (!id || !name) continue;
            if (/^\s*enabled:\s*false\s*$/m.test(content)) continue;
            out.push({
                id,
                name,
                isTemporary: /^\s*is_temporary:\s*true\s*$/m.test(content),
                // 模块内的小分类：subcategories: EE科研, 其他
                subcategories: (content.match(/^\s*subcategories:\s*(.+)$/m)?.[1] ?? "")
                    .split(/[,，、]/)
                    .map(item => item.trim())
                    .filter(Boolean)
            });
        }
        return out;
    }

    // 分类名 → 所属模块。手机速记里写"EE科研"就知道该归 自我提升。
    async refreshCategoryMap() {
        const map = new Map();
        const byName = new Map();
        const moduleNames = [];
        try {
            for (const module of await this.moduleCatalog()) {
                if (module.name) {
                    moduleNames.push(module.name);
                    byName.set(module.name, { id: module.id, name: module.name });
                }
                if (module.isTemporary) continue;
                for (const name of module.subcategories ?? []) {
                    if (!map.has(name)) map.set(name, { id: module.id, name: module.name });
                }
            }
        } catch (error) {
            console.warn("Personal OS：读模块分类失败", error.message);
        }
        this.categoryMap = map;
        // 模块名也留着：解析时从标题里剔掉，并且认它当模块；长的先剔
        this.modulesByName = byName;
        this.moduleNames = moduleNames.sort((a, b) => b.length - a.length);
        return map;
    }

    async schoolModule() {
        const modules = await this.moduleCatalog();
        return modules.find(module => module.isTemporary) ?? { id: "temporary", name: "学习" };
    }

    // ===== 每日提醒：每天给指定模块生成一条 P2 任务 =====

    parseDailyTasks() {
        return String(this.settings.dailyTasks ?? "")
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(line => line && !line.startsWith("//"))
            .map(line => {
                const parts = line.split("=").map(part => part.trim());
                return parts[0] ? { title: parts[0], moduleName: parts[1] ?? "" } : null;
            })
            .filter(Boolean);
    }

    async ensureDailyTasks(options = {}) {
        if (!this.settings.dailyReminder) return { created: 0 };
        const specs = this.parseDailyTasks();
        if (!specs.length) return { created: 0 };

        const today = dateKey(new Date());
        this.state = this.state ?? { settings: this.settings, imported: {} };
        const ahead = Math.max(0, Math.min(31, Number(this.settings.dailyAhead ?? 1) || 0));
        if (this.state.dailyRunDate === today && !options.force) return { created: 0 };

        try {
            const service = await this.loadTaskService();
            const modules = await this.moduleCatalog();
            const fallback = modules.find(module => module.isTemporary) ?? { id: "temporary", name: "学习" };
            const existing = await service.loadAllTasks();
            const created = [];

            // 今天 + 往后 ahead 天都先铺好，这样明天打开就能看到它们
            const days = [today];
            for (let offset = 1; offset <= ahead; offset++) days.push(shiftDays(today, offset));

            for (const day of days) {
                for (const spec of specs) {
                    const module = modules.find(item => item.name === spec.moduleName) ?? fallback;
                    const already = existing.find(task => task.date === day && task.title === spec.title);
                    if (already) {
                        // 早先生成的没有 kind 标记，这里补上，让它们能垫到列表最后
                        if (already.metadata?.kind !== "daily") {
                            await service.update(already.task_id, { metadata: { kind: "daily" } });
                        }
                        continue;
                    }
                    await service.create({
                        title: spec.title,
                        date: day,
                        priority: "P2",
                        module_id: module.id,
                        module: module.name,
                        completed: false,
                        // kind:: daily 让工作台把习惯类任务排到列表最底下
                        metadata: { kind: "daily" }
                    });
                    created.push(`${spec.title}（${module.name} · ${day.slice(5)}）`);
                }
            }
            this.state.dailyRunDate = today;
            await this.saveData(this.state);
            if (created.length) {
                if (options.showNotice) new Notice(`Personal OS：今日提醒 → ${created.join("、")}`);
                this.scheduleSync(400);
            }
            return { created: created.length, titles: created };
        } catch (error) {
            console.warn("Personal OS：生成每日提醒失败", error.message);
            return { created: 0, error: error.message };
        }
    }

    // 任务在 Personal OS 里被勾掉或删掉 → 把随手记里对应那一行收掉。
    // 反过来以文件里的每一行为准：先确认这行确实入过账，再看它对应任务的死活，
    // 这样老台账（只存了 task_id、没存原文行）一样能清干净。
    async pruneCapturedLines() {
        if (!this.settings.pruneCaptured) return { removed: 0 };
        const capture = this.capturePath();
        if (!capture || !fs.existsSync(capture)) return { removed: 0 };
        const ledger = this.state?.imported ?? {};
        const keys = Object.keys(ledger);
        // 台账整个丢了（早期换键/合并时真发生过）时，captureLog 还能当线索用，别直接不删了
        if (!keys.length && !(this.state?.captureLog ?? []).length) return { removed: 0 };

        let content = "";
        try { content = await fs.promises.readFile(capture, "utf8"); } catch (error) { return { removed: 0 }; }

        // 防冲突：随手记是"手机也在写"的文件，而 Syncthing 不会合并文本 —— 两端各写一次就必然
        // 产出一个 .sync-conflict 副本。所以只在①手机安静够了时间、②这一轮看到的内容和上一轮
        // 一模一样（说明它同步稳了、没在写）之后才动笔。quiet=0 等于关掉这道保护。
        const quietMinutes = Math.max(0, Number(this.settings.pruneQuietMinutes ?? 10) || 0);
        const signature = simpleHash(content);
        try {
            const stat = fs.statSync(capture);
            const idleMs = Date.now() - stat.mtimeMs;
            if (quietMinutes > 0 && idleMs < quietMinutes * 60000) {
                return { removed: 0, waiting: Math.ceil((quietMinutes * 60000 - idleMs) / 60000) };
            }
        } catch (error) { return { removed: 0 }; }
        if (this.state?.lastCaptureHash !== signature) {
            this.state = this.state ?? {};
            this.state.lastCaptureHash = signature;
            await this.saveData(this.state);
            return { removed: 0, settled: false };
        }

        let tasks;
        try { tasks = await this.readTasks(); } catch (error) { return { removed: 0 }; }
        const alive = new Map();
        for (const task of tasks) if (task.task_id) alive.set(task.task_id, task);
        const log = this.state?.captureLog ?? [];

        // 台账里所有能对上"哪一行"的线索：原文行、标题+日期（标题可从任务或入库记录补出来）
        const byLine = new Map();
        const byTitleDate = new Map();
        const index = (map, id, key) => {
            if (!id) return;
            const list = map.get(id) ?? [];
            list.push(key);
            map.set(id, list);
        };
        for (const key of keys) {
            const record = this.ledgerRecord(ledger[key]);
            const task = record.task_id ? alive.get(record.task_id) : null;
            const entry = log.find(item => item && item.task_id === record.task_id);
            index(byLine, record.line, key);
            const title = record.title || task?.title || entry?.title || "";
            const date = record.date || task?.date || entry?.date || "";
            if (title) index(byTitleDate, `${title}|${date}`, key);
        }

        const today = dateKey(new Date());
        const drop = new Set();
        const dead = new Set();
        // 台账会漏（早期换键、合并重复任务时丢过条目），曾有过任务早勾完了那行却永远删不掉。
        // 所以再给 captureLog 一次机会：入库记录里有 task_id + 标题 + 日期，但台账里查不到这条任务的键，
        // 就当"备用线索"用 —— 必须标题包含 **且** 那行里确实出现同一个日期才认，弱线索一律不用。
        const claimed = new Set(keys.map(key => this.ledgerRecord(ledger[key]).task_id).filter(Boolean));
        const logClues = [];
        for (const entry of log) {
            if (!entry?.task_id || claimed.has(entry.task_id)) continue;
            const title = String(entry.title ?? "").trim();
            if (title.length < 2) continue;
            for (const variant of this.titleVariants(title)) logClues.push({ task_id: entry.task_id, title: variant, date: entry.date ?? "" });
        }
        let inFence = false;
        for (const line of content.split(/\r?\n/)) {
            if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
            if (inFence) continue;
            const text = line.trim();
            if (!text) continue;

            const candidates = [];
            if (byLine.has(text)) candidates.push(...byLine.get(text));
            const parsed = this.parseMobileLine(line, this.courses, today);
            if (parsed) {
                if (ledger[parsed.key]) candidates.push(parsed.key);
                const stamp = `${parsed.title}|${parsed.date}`;
                if (byTitleDate.has(stamp)) candidates.push(...byTitleDate.get(stamp));
            }
            const flat = text.replace(/\s+/g, "");
            const extraIds = logClues.filter(clue => flat.includes(clue.title.replace(/\s+/g, ""))
                && this.dateMentioned(text, clue.date)).map(clue => clue.task_id);
            // 没入过账的行不能动：可能只是你随手写的一句话
            if (!candidates.length && !extraIds.length) continue;
            // 线索里只要有一条任务还活着且没做完，这行就留着
            const stillPending = [...extraIds, ...candidates.map(key => this.ledgerRecord(ledger[key]).task_id)]
                .some(id => {
                    const task = id ? alive.get(id) : null;
                    return task && !task.completed;
                });
            if (stillPending) continue;
            drop.add(text);
            for (const key of candidates) dead.add(key);
        }
        if (!drop.size) return { removed: 0 };

        const lines = content.split(/\r?\n/);
        const kept = lines.filter(line => !drop.has(line.trim()));
        const nextContent = `${kept.join("\n").replace(/\n{3,}/g, "\n\n")}\n`;
        try {
            const tmp = `${capture}.tmp`;
            await fs.promises.writeFile(tmp, nextContent, "utf8");
            await fs.promises.rm(capture, { force: true });
            await fs.promises.rename(tmp, capture);
        } catch (error) {
            console.warn("Personal OS：清理随手记失败", error.message);
            return { removed: 0, error: error.message };
        }
        for (const key of dead) delete ledger[key];
        // 记住"我笔下这份长什么样"，下一轮只有文件还是这个样子才允许再删
        this.state.lastCaptureHash = simpleHash(nextContent);
        await this.saveData(this.state);
        return { removed: lines.length - kept.length };
    }

    // 同名 + 同天 + 同优先级 + 同课程 的任务就是同一条事情，按出现顺序分组
    async duplicateGroups() {
        const groups = new Map();
        for (const task of await this.readTasks()) {
            if (!task.task_id) continue;
            const stamp = [task.title, task.date, task.priority, task.course, task.module_id].join("|");
            const list = groups.get(stamp) ?? [];
            list.push(task);
            groups.set(stamp, list);
        }
        return [...groups.values()].filter(list => list.length > 1);
    }

    // 重复的一律只留最早那条（文件里排在上面的）。不会自己跑：
    // 删任务要你点头，所以挂在设置页按钮和命令面板里，手动触发。
    async mergeDuplicates(options = {}) {
        const groups = await this.duplicateGroups();
        if (!groups.length) {
            if (options.showNotice) new Notice("Personal OS：没有同名同天的重复任务");
            return { groups: 0, removed: 0 };
        }
        const service = await this.loadTaskService();
        const ledger = this.state?.imported ?? {};
        const merged = [];
        let removed = 0;
        for (const list of groups) {
            const [survivor, ...rest] = list;
            for (const dup of rest) {
                try {
                    await service.delete(dup.task_id);
                } catch (error) {
                    console.warn("Personal OS：合并重复任务失败", dup.task_id, error.message);
                    continue;
                }
                removed += 1;
                // 台账里指向被删那条的键，改指留下来的那条，随手记的行才不会失联
                for (const [key, value] of Object.entries(ledger)) {
                    const record = this.ledgerRecord(value);
                    if (record.task_id === dup.task_id) {
                        ledger[key] = { ...record, task_id: survivor.task_id };
                    }
                }
            }
            merged.push(`${survivor.title}（${survivor.date || "无日期"}）留 1 删 ${rest.length}`);
        }
        await this.saveData(this.state);
        this.scheduleSync(400);
        if (options.showNotice) new Notice(`Personal OS：合并 ${merged.length} 组重复，删掉 ${removed} 条\n${merged.join("\n")}`);
        return { groups: merged.length, removed, 明细: merged };
    }

    // 一轮手机往返：补今日提醒 → 收新行 → （可选）清掉已完成的行 → 刷新看板
    async runPhoneRound(options = {}) {
        // 分类清单可能刚在注册表里被改过，每轮重读一次（cachedRead，很便宜）
        await this.refreshCategoryMap().catch(() => undefined);
        const daily = await this.ensureDailyTasks(options);
        const imported = await this.importFromPhone(options);
        const pruned = await this.pruneCapturedLines();
        // 跨天了：今天没做完的要从"今天"挪到"逾期"，哪怕这条round没有别的变动也得重画看板
        const rolled = this.state?.boardDate !== dateKey(new Date());
        if (daily.created || imported.imported || pruned.removed || rolled) {
            await this.sync({ reason: rolled ? "day" : "phone" }).catch(() => undefined);
        }
        if (options.showNotice) {
            new Notice(`Personal OS：提醒 ${daily.created}，新收 ${imported.imported}，清掉 ${pruned.removed} 行${rolled ? "，跨天重画看板" : ""}`);
        }
        return { daily, imported, pruned, rolled };
    }

    scheduleSync(delay = 1200) {
        if (this.syncTimer) window.clearTimeout(this.syncTimer);
        this.syncTimer = window.setTimeout(() => {
            this.syncTimer = null;
            this.sync({ reason: "vault" }).catch(error => console.warn("Personal OS 课程同步失败：", error));
        }, delay);
    }
}

class CourseSyncSettingTab extends PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    async renderCourses() {
        const box = this.containerEl.querySelector("[data-course-preview]");
        if (!box) return;
        const list = this.plugin.courses;
        box.textContent = list.length
            ? `${list.length} 门：${list.join("、")}`
            : "没读到课程，检查上面的路径";
    }

    display() {
        const { containerEl } = this;
        containerEl.empty();

        new Setting(containerEl)
            .setName("开启课程同步")
            .setDesc("关掉之后工作台仍然能选课程，只是不再往知识库里写文件。")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.enabled)
                .onChange(async value => {
                    this.plugin.settings.enabled = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("知识库路径")
            .setDesc("另一个 Obsidian 库在磁盘上的位置。")
            .addText(text => text
                .setPlaceholder("D:/Obsidian/你的知识库")
                .setValue(this.plugin.settings.vaultDir)
                .onChange(async value => {
                    this.plugin.settings.vaultDir = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("课程所在文件夹")
            .setDesc("相对知识库根目录；它下面一层的子文件夹会被当成课程。")
            .addText(text => text
                .setPlaceholder("01 学校课程/本学期")
                .setValue(this.plugin.settings.courseRoot)
                .onChange(async value => {
                    this.plugin.settings.courseRoot = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("生成的文件名")
            .setDesc("每门课文件夹里的那一页任务；重名且不是本插件生成的文件会被跳过。")
            .addText(text => text
                .setPlaceholder("PersonalOS 任务.md")
                .setValue(this.plugin.settings.fileName)
                .onChange(async value => {
                    this.plugin.settings.fileName = value.trim() || DEFAULT_SETTINGS.fileName;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("已完成任务保留天数")
            .setDesc("课程页里「最近完成」只列这些天内的，避免越堆越长。")
            .addText(text => text
                .setPlaceholder("14")
                .setValue(String(this.plugin.settings.completedDays))
                .onChange(async value => {
                    const number = Number(value);
                    this.plugin.settings.completedDays = Number.isFinite(number) ? Math.max(0, number) : DEFAULT_SETTINGS.completedDays;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("启动时自动同步一次")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.syncOnStartup)
                .onChange(async value => {
                    this.plugin.settings.syncOnStartup = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("手机端：任务看板")
            .setDesc("在知识库的下面那个文件夹里生成一页只给手机看的看板（逾期/今天/七天内/30 天内）。")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.mobileBoard)
                .onChange(async value => {
                    this.plugin.settings.mobileBoard = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("手机端：看板位置")
            .setDesc("看板写在「知识库 / 这个文件夹 / 看板文件名」里。")
            .addText(text => text
                .setPlaceholder("00 收件箱")
                .setValue(this.plugin.settings.mobileFolder)
                .onChange(async value => {
                    this.plugin.settings.mobileFolder = value.trim() || DEFAULT_SETTINGS.mobileFolder;
                    await this.plugin.saveSettings();
                }))
            .addText(text => text
                .setPlaceholder("任务看板.md")
                .setValue(this.plugin.settings.boardFileName)
                .onChange(async value => {
                    this.plugin.settings.boardFileName = value.trim() || DEFAULT_SETTINGS.boardFileName;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("手机端：随手记入口")
            .setDesc("你在手机上写字的那个文件（相对知识库根目录）。以 - 开头的行会被收进任务库。")
            .addText(text => text
                .setPlaceholder("00 收件箱")
                .setValue(this.plugin.settings.captureFolder)
                .onChange(async value => {
                    this.plugin.settings.captureFolder = value.trim() || DEFAULT_SETTINGS.captureFolder;
                    await this.plugin.saveSettings();
                }))
            .addText(text => text
                .setPlaceholder("随手记.md")
                .setValue(this.plugin.settings.captureFileName)
                .onChange(async value => {
                    this.plugin.settings.captureFileName = value.trim() || DEFAULT_SETTINGS.captureFileName;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("手机端：收新行 + 重画看板")
            .setDesc(`每 30 秒看一次随手记：新行进 ${TASK_FOLDER}（按内容去重）；看板由电脑重画，手机上只看。上次执行：${this.plugin.lastBoardApply ?? "—"}`)
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.importFromPhone)
                .onChange(async value => {
                    this.plugin.settings.importFromPhone = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("每日提醒")
            .setDesc("每天第一次跑到时，为下面清单里的每一行生成一条 P2 任务（当天已有同名任务就跳过）。")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.dailyReminder)
                .onChange(async value => {
                    this.plugin.settings.dailyReminder = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("提醒清单")
            .setDesc("格式：任务名 = 模块名。不写模块就归到学校模块（注册表里的临时模块）。")
            .addTextArea(area => {
                area.setValue(this.plugin.settings.dailyTasks);
                area.onChange(async value => {
                    this.plugin.settings.dailyTasks = value;
                    await this.plugin.saveSettings();
                });
                area.inputEl.rows = 4;
                area.inputEl.style.width = "100%";
            });

        new Setting(containerEl)
            .setName("提前生成几天")
            .setDesc("0 = 只生成今天；1 = 今天和明天都先铺好（默认）；最多 31 = 整月都能提前排上。")
            .addText(text => text
                .setPlaceholder("1")
                .setValue(String(this.plugin.settings.dailyAhead ?? 1))
                .onChange(async value => {
                    const number = Number(value);
                    this.plugin.settings.dailyAhead = Number.isFinite(number) ? Math.max(0, Math.min(31, number)) : 1;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("做完就从随手记删掉那行（默认关）")
            .setDesc("关着是对的：随手记是「手机写、电脑读」的文件，电脑一端也去改它，Syncthing 不会合并，只会把两边拆成冲突副本（你最新写的行就会被留在副本里）。现在改成在看板底部列出「可以在手机上删掉的行」，你在手机上顺手清一下就行。真要打开就配合下面那个安静期，但偶尔仍会撞。")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.pruneCaptured === true)
                .onChange(async value => {
                    this.plugin.settings.pruneCaptured = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("在看板上列出「可以在手机上删掉的行」")
            .setDesc("随手记里那些对应的任务已经勾完的行，原样列到任务看板底部，你在手机上照着删即可（对不上任务或还没做完的不会列出来）。")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.pruneHints !== false)
                .onChange(async value => {
                    this.plugin.settings.pruneHints = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("删行前等手机安静几分钟")
            .setDesc("默认 10。随手记是手机和电脑都会写的文件，Syncthing 不会合并文本：两边各改一次就会多出一个 .sync-conflict 副本。所以插件只在「文件 N 分钟没被动过、而且连续两轮看到的内容一模一样」时才下笔删行。填 0 = 不等（做完立刻删，但撞冲突的风险回来）。")
            .addText(text => text
                .setPlaceholder("10")
                .setValue(String(this.plugin.settings.pruneQuietMinutes ?? 10))
                .onChange(async value => {
                    const number = Number(value);
                    this.plugin.settings.pruneQuietMinutes = Number.isFinite(number) ? Math.max(0, Math.min(180, number)) : 10;
                    await this.plugin.saveSettings();
                }));

        let mergeButton = null;
        new Setting(containerEl)
            .setName("清理重复任务")
            .setDesc("同名 + 同天 + 同优先级 + 同课程 算同一条，每组只留最早那条。这一步会真删任务，所以只有你点才动，插件自己不会跑。")
            .addButton(button => {
                mergeButton = button;
                button.setButtonText("检查中…").setCta().onClick(async () => {
                    const result = await this.plugin.mergeDuplicates({ showNotice: true });
                    button.setButtonText(result.removed ? `又发现重复，再合并一次（已删 ${result.removed} 条）` : "没有同名同天的重复");
                });
            });
        void this.plugin.duplicateGroups().then(groups => {
            if (!mergeButton) return;
            // 注意：这里拿到的是 ButtonComponent，改文字要用 setButtonText
            mergeButton.setButtonText(groups.length
                ? `合并 ${groups.length} 组重复（多 ${groups.reduce((n, l) => n + l.length - 1, 0)} 条）`
                : "没有同名同天的重复");
        }).catch(() => undefined);

        new Setting(containerEl)
            .setName("当前课程")
            .setDesc("课程名来自知识库《本学期》下的文件夹；按钮重新扫一遍。")
            .addButton(button => button
                .setButtonText("重新读取课程列表")
                .onClick(async () => {
                    await this.plugin.refreshCourses();
                    await this.renderCourses();
                }))
            .descEl.createEl("div", {
                text: this.plugin.courses.length
                    ? `${this.plugin.courses.length} 门：${this.plugin.courses.join("、")}`
                    : "没读到课程，检查上面的路径",
                attr: { "data-course-preview": "1" }
            });

        new Setting(containerEl)
            .setName("立即同步")
            .setDesc(`上次同步：${this.plugin.status.lastSync || "—"} ｜ ${this.plugin.status.note}`)
            .addButton(button => button
                .setButtonText("同步一次")
                . setCta(true)
                .onClick(async () => {
                    await this.plugin.sync({ showNotice: true });
                    this.display();
                }));
    }
}

module.exports = CourseSyncPlugin;
