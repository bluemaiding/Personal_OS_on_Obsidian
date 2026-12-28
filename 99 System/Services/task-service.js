(function createPersonalOsTaskService(app) {
    const TASK_FOLDER = "01 Tasks";
    const LEGACY_TASK_PATH = "01 Tasks/Tasks.md";
    const STANDARD_FIELDS = [
        "task_id", "priority", "module_id", "module", "goal_id", "date"
    ];
    const OPTIONAL_FIELDS = ["series_id", "schedule_type", "course"];
    let writeQueue = Promise.resolve();

    function meta(text, key) {
        const match = String(text ?? "").match(
            new RegExp(`\\[${key}::\\s*([^\\]]+)\\]`)
        );
        return match ? match[1].trim() : "";
    }

    function cleanTitle(text) {
        return String(text ?? "")
            .replace(/\[[A-Za-z0-9_-]+::[^\]]*\]/g, "")
            .replace(/\s+✅\s+\d{4}-\d{2}-\d{2}\s*$/, "")
            .trim();
    }

    function safeInline(value) {
        return String(value ?? "")
            .replace(/[\r\n]+/g, " ")
            .replace(/\]/g, "）")
            .trim();
    }

    function isDateKey(value) {
        const match = String(value ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!match) return false;
        const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
        return date.getFullYear() === Number(match[1])
            && date.getMonth() === Number(match[2]) - 1
            && date.getDate() === Number(match[3]);
    }

    function monthKey(date) {
        if (!isDateKey(date)) return "";
        return String(date).slice(0, 7);
    }

    function monthPath(month) {
        return `${TASK_FOLDER}/${month}.md`;
    }

    function generateTaskId() {
        if (typeof globalThis.crypto?.randomUUID === "function") {
            return `task-${globalThis.crypto.randomUUID()}`;
        }
        const random = Math.random().toString(36).slice(2, 12);
        return `task-${Date.now().toString(36)}-${random}`;
    }

    function metadataFromText(text) {
        const metadata = {};
        const pattern = /\[([A-Za-z0-9_-]+)::\s*([^\]]*)\]/g;
        let match;
        while ((match = pattern.exec(String(text ?? "")))) {
            metadata[match[1]] = match[2].trim();
        }
        return metadata;
    }

    function parseTaskLine(line, path, lineNumber) {
        const match = String(line ?? "").match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
        if (!match) return null;
        const text = match[2].trim();
        const metadata = metadataFromText(text);
        const taskId = metadata.task_id || "";
        return {
            task_id: taskId,
            title: cleanTitle(text),
            date: metadata.date || "",
            module_id: metadata.module_id || "",
            module: metadata.module || "",
            course: metadata.course || "",
            goal_id: metadata.goal_id || "",
            priority: metadata.priority || "P2",
            completed: match[1].toLowerCase() === "x",
            series_id: metadata.series_id || "",
            schedule_type: metadata.schedule_type || "",
            metadata,
            text,
            path,
            line: lineNumber
        };
    }

    function validateTask(task) {
        if (!safeInline(task.title)) throw new Error("任务名称不能为空");
        if (!isDateKey(task.date)) throw new Error("任务日期无效");
        if (!safeInline(task.module_id)) throw new Error("任务模块不能为空");
        if (!safeInline(task.module)) throw new Error("任务模块名称不能为空");
        if (!["P0", "P1", "P2"].includes(String(task.priority))) {
            throw new Error("任务优先级无效");
        }
    }

    function normalizedTask(input, options = {}) {
        const task = {
            ...input,
            task_id: safeInline(options.keepTaskId || input.task_id || generateTaskId()),
            title: safeInline(input.title),
            date: safeInline(input.date),
            module_id: safeInline(input.module_id),
            module: safeInline(input.module),
            course: safeInline(input.course ?? input.metadata?.course),
            goal_id: safeInline(input.goal_id),
            priority: safeInline(input.priority || "P2"),
            completed: Boolean(input.completed),
            series_id: safeInline(input.series_id),
            schedule_type: safeInline(input.schedule_type),
            metadata: { ...(input.metadata ?? {}) }
        };
        validateTask(task);
        return task;
    }

    function taskLine(task) {
        const core = [
            `[task_id:: ${safeInline(task.task_id)}]`,
            `[priority:: ${safeInline(task.priority || "P2")}]`,
            `[module_id:: ${safeInline(task.module_id)}]`,
            `[module:: ${safeInline(task.module)}]`
        ];
        // course 在 OPTIONAL_FIELDS 里，metadata 循环不会重复输出它
        if (task.course) core.push(`[course:: ${safeInline(task.course)}]`);
        if (task.goal_id) core.push(`[goal_id:: ${safeInline(task.goal_id)}]`);
        core.push(`[date:: ${safeInline(task.date)}]`);
        if (task.series_id) core.push(`[series_id:: ${safeInline(task.series_id)}]`);
        if (task.schedule_type) core.push(`[schedule_type:: ${safeInline(task.schedule_type)}]`);

        const ignored = new Set([...STANDARD_FIELDS, ...OPTIONAL_FIELDS]);
        for (const [key, value] of Object.entries(task.metadata ?? {})) {
            if (ignored.has(key) || value === "" || value === undefined || value === null) continue;
            core.push(`[${safeInline(key)}:: ${safeInline(value)}]`);
        }
        return `- [${task.completed ? "x" : " "}] ${safeInline(task.title)} ${core.join(" ")}`;
    }

    function compareTasks(a, b) {
        return String(a.date).localeCompare(String(b.date))
            || String(a.module).localeCompare(String(b.module), "zh-CN")
            || String(a.priority).localeCompare(String(b.priority))
            || String(a.title).localeCompare(String(b.title), "zh-CN")
            || String(a.task_id).localeCompare(String(b.task_id));
    }

    // 定点写入：日期与模块都不变时，任务行仍属于原来的 `## 日期` / `### 模块` 分组，
    // 只需要替换那一行，不必重写整月文件（分组顺序变化才需要 monthDocument 重建）。
    function canSpliceInPlace(current, updated) {
        return current.date === updated.date
            && current.module === updated.module
            && current.module_id === updated.module_id;
    }

    function spliceTaskLine(content, current, updated) {
        const lines = String(content ?? "").split(/\r?\n/);
        const existing = parseTaskLine(lines[current.line], current.path, current.line);
        if (!existing || existing.task_id !== current.task_id) return null;
        lines[current.line] = taskLine(updated);
        return lines.join("\n");
    }

    function monthDocument(month, tasks) {
        const [year, monthNumber] = month.split("-");
        const sorted = [...tasks].sort(compareTasks);
        const lines = [`# ${year}年${Number(monthNumber)}月任务`, ""];
        let currentDate = "";
        let currentModule = "";
        for (const task of sorted) {
            if (task.date !== currentDate) {
                currentDate = task.date;
                currentModule = "";
                if (lines.at(-1) !== "") lines.push("");
                lines.push(`## ${task.date}`, "");
            }
            if (task.module !== currentModule) {
                currentModule = task.module;
                lines.push(`### ${task.module}`, "");
            }
            lines.push(taskLine(task));
        }
        return `${lines.join("\n").trimEnd()}\n`;
    }

    async function ensureFolder() {
        if (!app.vault.getAbstractFileByPath(TASK_FOLDER)) {
            await app.vault.createFolder(TASK_FOLDER);
        }
    }

    async function writeMonth(month, tasks) {
        await ensureFolder();
        const path = monthPath(month);
        const content = monthDocument(month, tasks.filter(task => monthKey(task.date) === month));
        const file = app.vault.getAbstractFileByPath(path);
        if (file) await app.vault.process(file, () => content);
        else await app.vault.create(path, content);
    }

    async function loadAllTasks() {
        const files = app.vault.getMarkdownFiles()
            .filter(file => file.path.startsWith(`${TASK_FOLDER}/`))
            .filter(file => /^\d{4}-\d{2}\.md$/.test(file.name))
            .sort((a, b) => a.path.localeCompare(b.path));
        const tasks = [];
        for (const file of files) {
            const content = await app.vault.cachedRead(file);
            content.split(/\r?\n/).forEach((line, lineNumber) => {
                const task = parseTaskLine(line, file.path, lineNumber);
                if (task) tasks.push(task);
            });
        }
        return tasks.sort(compareTasks);
    }

    function enqueue(operation) {
        const next = writeQueue.then(operation, operation);
        writeQueue = next.catch(() => undefined);
        return next;
    }

    async function rewriteAffected(tasks, months) {
        for (const month of [...months].filter(Boolean).sort()) {
            await writeMonth(month, tasks);
        }
    }

    async function batchCreate(inputs) {
        return enqueue(async () => {
            if (!Array.isArray(inputs) || !inputs.length) return [];
            const existing = await loadAllTasks();
            const knownIds = new Set(existing.map(task => task.task_id));
            const created = inputs.map(input => {
                let task = normalizedTask(input);
                while (knownIds.has(task.task_id)) {
                    task = normalizedTask({ ...input, task_id: generateTaskId() });
                }
                knownIds.add(task.task_id);
                return task;
            });
            const nextTasks = [...existing, ...created];
            await rewriteAffected(nextTasks, new Set(created.map(task => monthKey(task.date))));
            return created;
        });
    }

    async function create(input) {
        const [created] = await batchCreate([input]);
        return created;
    }

    async function update(taskId, changes) {
        return enqueue(async () => {
            const tasks = await loadAllTasks();
            const index = tasks.findIndex(task => task.task_id === taskId);
            if (index < 0) throw new Error(`找不到任务：${taskId}`);
            const current = tasks[index];
            const updated = normalizedTask(
                { ...current, ...changes, metadata: { ...current.metadata, ...(changes.metadata ?? {}) } },
                { keepTaskId: current.task_id }
            );
            tasks[index] = updated;

            // 优先只改那一行，避免整月重写带来的额外索引与重绘开销。
            if (canSpliceInPlace(current, updated)) {
                const file = app.vault.getAbstractFileByPath(current.path);
                if (file) {
                    let spliced = false;
                    await app.vault.process(file, content => {
                        const next = spliceTaskLine(content, current, updated);
                        if (next === null) return content;
                        spliced = true;
                        return next;
                    });
                    if (spliced) return updated;
                }
            }

            await rewriteAffected(tasks, new Set([
                monthKey(current.date), monthKey(updated.date)
            ]));
            return updated;
        });
    }

    async function remove(taskId) {
        return enqueue(async () => {
            const tasks = await loadAllTasks();
            const current = tasks.find(task => task.task_id === taskId);
            if (!current) throw new Error(`找不到任务：${taskId}`);
            const remaining = tasks.filter(task => task.task_id !== taskId);
            await rewriteAffected(remaining, new Set([monthKey(current.date)]));
            return current;
        });
    }

    async function removeMany(taskIds) {
        return enqueue(async () => {
            const requestedIds = new Set(
                (Array.isArray(taskIds) ? taskIds : [])
                    .map(id => safeInline(id))
                    .filter(Boolean)
            );
            if (!requestedIds.size) return [];

            const tasks = await loadAllTasks();
            const removed = tasks.filter(task => requestedIds.has(task.task_id));
            if (!removed.length) return [];

            const remaining = tasks.filter(task => !requestedIds.has(task.task_id));
            const months = new Set(removed.map(task => monthKey(task.date)));
            await rewriteAffected(remaining, months);
            return removed;
        });
    }

    async function duplicate(taskId, overrides = {}) {
        const source = (await loadAllTasks()).find(task => task.task_id === taskId);
        if (!source) throw new Error(`找不到任务：${taskId}`);
        return create({
            ...source,
            ...overrides,
            task_id: generateTaskId(),
            completed: false,
            metadata: { ...source.metadata, ...(overrides.metadata ?? {}), task_id: undefined }
        });
    }

    async function move(taskId, destination) {
        const changes = typeof destination === "string"
            ? { date: destination }
            : { ...(destination ?? {}) };
        return update(taskId, changes);
    }

    async function setCompleted(taskId, completed) {
        return update(taskId, { completed: Boolean(completed) });
    }

    async function renameModule(moduleId, moduleName) {
        return enqueue(async () => {
            const tasks = await loadAllTasks();
            const affected = tasks.filter(task => task.module_id === moduleId);
            if (!affected.length) return 0;
            const months = new Set(affected.map(task => monthKey(task.date)));
            for (const task of affected) task.module = safeInline(moduleName);
            await rewriteAffected(tasks, months);
            return affected.length;
        });
    }

    async function findById(taskId) {
        return (await loadAllTasks()).find(task => task.task_id === taskId) ?? null;
    }

    return Object.freeze({
        TASK_FOLDER,
        LEGACY_TASK_PATH,
        meta,
        cleanTitle,
        generateTaskId,
        loadAllTasks,
        findById,
        create,
        update,
        delete: remove,
        deleteMany: removeMany,
        duplicate,
        batchCreate,
        move,
        setCompleted,
        renameModule
    });
})
