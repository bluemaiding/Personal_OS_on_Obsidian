(function createPersonalOsTaskUi(context) {
    const { app, dv, taskService, dateKit } = context;
    const modules = (context.modules ?? []).map(module => ({
        id: String(module.id ?? ""),
        name: String(module.name ?? module.id ?? ""),
        enabled: module.enabled !== false,
        isTemporary: Boolean(module.isTemporary ?? module.is_temporary),
        // 模块注册表里的 subcategories: EE科研, 其他 —— 任务的小分类
        subcategories: String(module.subcategories ?? module.subCategories ?? "")
            .split(/[,，、]/)
            .map(item => item.trim())
            .filter(Boolean)
    })).filter(module => module.id && module.enabled);
    const goals = (context.goals ?? []).map(goal => ({
        id: String(goal.id ?? ""),
        module_id: String(goal.module_id ?? ""),
        type: String(goal.type ?? ""),
        title: String(goal.title ?? goal.id ?? ""),
        status: String(goal.status ?? "pending")
    })).filter(goal => goal.id);
    const moduleById = new Map(modules.map(module => [module.id, module]));

    function escapeHtml(value) {
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/\"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function todayKey() {
        const date = new Date();
        return [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, "0"),
            String(date.getDate()).padStart(2, "0")
        ].join("-");
    }

    function dateKey(date) {
        return [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, "0"),
            String(date.getDate()).padStart(2, "0")
        ].join("-");
    }

    function parseDateKey(value) {
        const match = String(value ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!match) return null;
        const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
        return dateKey(date) === value ? date : null;
    }

    function availableGoals(moduleId) {
        return goals.filter(goal =>
            goal.module_id === moduleId
            && goal.status !== "completed"
            && goal.status !== "paused"
        );
    }

    function moduleOptions(selectedId) {
        return modules.map(module => `
            <option value="${escapeHtml(module.id)}" ${module.id === selectedId ? "selected" : ""}>
                ${escapeHtml(module.name)}
            </option>`).join("");
    }

    function priorityOptions(selected = "P1") {
        return ["P0", "P1", "P2"].map(priority => `
            <option value="${priority}" ${priority === selected ? "selected" : ""}>${priority}</option>
        `).join("");
    }

    const GOAL_NONE_OPTION = `<option value="">不关联目标</option>`;

    // ===== 小分类（存在任务的 [course::] 字段里） =====
    // NJU学习：选项 = 知识库《本学期》的课程，标签叫"课程"
    // 其它模块：选项 = 模块注册表里的 subcategories，标签叫"分类"
    // 两边共用同一个字段，所以任务服务、工作台标签、手机速记都不用改结构。

    function courseList() {
        const list = window.personalOsCourses?.list;
        return Array.isArray(list) ? list.filter(Boolean) : [];
    }

    function categoriesFor(module) {
        if (!module) return { label: "分类", names: [] };
        if (module.isTemporary) return { label: "课程", names: courseList() };
        return { label: "分类", names: module.subcategories ?? [] };
    }

    function categoryNamesOf(moduleId) {
        return categoriesFor(moduleById.get(moduleId)).names;
    }

    // 所有模块的分类并集，给任务管理的筛选和批量修改用
    function allCategoryNames() {
        const names = new Set(courseList());
        for (const module of modules) for (const name of module.subcategories) names.add(name);
        return [...names];
    }

    function optionList(names, selected, noneText) {
        return `<option value="">${escapeHtml(noneText)}</option>` + names.map(name => `
                <option value="${escapeHtml(name)}" ${name === selected ? "selected" : ""}>
                    ${escapeHtml(name)}
                </option>`).join("");
    }

    function courseOptions(selected = "") {
        return optionList(courseList(), selected, "不关联课程");
    }

    function categoryOptions(moduleId, selected = "") {
        const { names, label } = categoriesFor(moduleById.get(moduleId));
        return optionList(names, selected, `不关联${label}`);
    }

    // 返回当前模块该不该显示这个下拉，并把标签文字跟着模块改
    function setCourseOptions(select, moduleId, selected = "") {
        const module = moduleById.get(moduleId);
        const { names, label } = categoriesFor(module);
        const usable = names.length > 0;
        select.innerHTML = usable
            ? optionList(names, names.includes(selected) ? selected : "", `不关联${label}`)
            : `<option value="">这个模块没配分类</option>`;
        select.disabled = !usable;
        select.value = usable && names.includes(selected) ? selected : "";
        select.setAttribute("aria-label", `关联${label}`);
        const field = select.closest(".pos-task-field");
        field?.toggleAttribute("hidden", false);
        if (!usable && field) field.hidden = true;
        const caption = field?.querySelector("[data-category-label]");
        if (caption) caption.textContent = `关联${label}`;
        return usable;
    }

    const GOAL_TYPE_LABELS = { goal: "目标", main: "总目标", stage: "阶段目标", week: "周目标" };

    // 按层级分组的可选项；任务可以挂任意一级的目标，不再强制"只能挂周目标"
    function goalOptionsHtml(moduleId, selected = "") {
        const options = availableGoals(moduleId);
        const groups = ["goal"].map(type => {
            const items = options.filter(goal => goal.type === type);
            if (!items.length) return "";
            return `<optgroup label="${GOAL_TYPE_LABELS[type]}">` + items.map(goal => `
                    <option value="${escapeHtml(goal.id)}" ${goal.id === selected ? "selected" : ""}>${escapeHtml(goal.title)}</option>`).join("")
                + `</optgroup>`;
        }).join("");
        return `<option value="" ${selected ? "" : "selected"}>不关联目标</option>` + (groups
            || `<option value="">${escapeHtml(moduleById.get(moduleId)?.name ?? "该模块")}还没有目标</option>`);
    }

    function setGoalOptions(select, moduleId, selectedGoalId = "") {
        select.innerHTML = goalOptionsHtml(moduleId, selectedGoalId);
        select.disabled = false;
        const options = availableGoals(moduleId);
        select.value = selectedGoalId && options.some(goal => goal.id === selectedGoalId)
            ? selectedGoalId
            : "";
    }

    function taskPayload(values) {
        const module = moduleById.get(values.module_id);
        if (!module) throw new Error("请选择有效模块");
        if (!String(values.title ?? "").trim()) throw new Error("请输入任务名称");
        if (!parseDateKey(values.date)) throw new Error("请选择有效日期");
        if (values.goal_id) {
            const goal = goals.find(item =>
                item.id === values.goal_id
                && item.module_id === module.id
            );
            if (!goal) throw new Error("关联目标不属于当前模块，请重新选择");
        }
        return {
            title: String(values.title).trim(),
            date: values.date,
            module_id: module.id,
            module: module.name,
            priority: values.priority,
            course: categoryNamesOf(module.id).includes(String(values.course ?? "").trim())
                ? String(values.course).trim() : "",
            goal_id: values.goal_id ?? ""
        };
    }

    // 弹窗挂在 body 上，拿不到 .personal-dashboard 上的 --pos-* 调色板，
    // 打开时把计算好的变量原样拷一份过来，否则背景会解析失败变成透明。
    function copyPosPalette(target) {
        const source = dv.container?.closest?.(".personal-dashboard") ?? dv.container;
        if (!source || typeof getComputedStyle(source)[Symbol.iterator] !== "function") return;
        const style = getComputedStyle(source);
        for (const name of style) {
            if (name.startsWith("--pos-")) target.style.setProperty(name, style.getPropertyValue(name));
        }
    }

    function createModal(title, className = "") {
        document.querySelector(".pos-task-modal-layer")?.remove();
        const layer = document.createElement("div");
        layer.className = "pos-task-modal-layer";
        copyPosPalette(layer);
        layer.innerHTML = `
            <section class="pos-task-modal ${className}" role="dialog" aria-modal="true">
                <header class="pos-task-modal-header">
                    <h2>${escapeHtml(title)}</h2>
                    <button type="button" class="pos-task-modal-close" aria-label="关闭">×</button>
                </header>
                <div class="pos-task-modal-body"></div>
            </section>`;
        document.body.appendChild(layer);
        const close = () => layer.remove();
        layer.querySelector(".pos-task-modal-close").addEventListener("click", close);
        layer.addEventListener("click", event => {
            if (event.target === layer) close();
        });
        layer.querySelector(".pos-task-modal").addEventListener("click", event => {
            event.stopPropagation();
        });
        return { layer, body: layer.querySelector(".pos-task-modal-body"), close };
    }

    async function openEditor(options = {}) {
        const mode = options.mode === "edit" ? "edit" : "create";
        const source = options.task
            ?? (options.taskId ? await taskService.findById(options.taskId) : null)
            ?? {};
        // 目标本身就是一条带 [kind:: goal] 的任务，编辑弹窗按这个标记自动切成"目标口径"：
        // 日期那一栏是终止日，课程/关联目标对目标没意义，直接藏掉。
        const goalMode = options.goalMode === true || source.metadata?.kind === "goal";
        const noun = goalMode ? "目标" : "任务";
        const selectedModuleId = String(
            source.module_id ?? options.moduleId ?? modules[0]?.id ?? ""
        );
        const modalTitle = mode === "edit"
            ? `编辑${noun}`
            : options.duplicateSource
                ? `复制${noun}`
                : `添加${noun}`;
        const modal = createModal(modalTitle, "pos-task-editor-modal");
        const initialDate = source.date ?? options.date ?? todayKey();
        const dateField = dateKit
            ? dateKit.fieldMarkup({ name: "date", value: initialDate, label: "选择日期" })
            : `<input name="date" type="date" value="${escapeHtml(initialDate)}">`;
        modal.body.innerHTML = `
            <form class="pos-task-editor-form">
                <label class="pos-task-field pos-task-field-wide">
                    <span>${noun}名称</span>
                    <input name="title" type="text" value="${escapeHtml(source.title ?? "")}" autocomplete="off">
                </label>
                <label class="pos-task-field">
                    <span>${goalMode ? "终止日期" : "日期"}</span>
                    ${dateField}
                </label>
                <label class="pos-task-field">
                    <span>模块</span>
                    <select name="module_id">${moduleOptions(selectedModuleId)}</select>
                </label>
                <label class="pos-task-field" data-course-field>
                    <span data-category-label>课程</span>
                    <select name="course"></select>
                </label>
                <label class="pos-task-field">
                    <span>优先级</span>
                    <select name="priority">${priorityOptions(source.priority ?? "P1")}</select>
                </label>
                <label class="pos-task-field">
                    <span>关联目标</span>
                    <select name="goal_id"></select>
                </label>
                <footer class="pos-task-modal-actions">
                    <button type="button" data-task-cancel>取消</button>
                    <button type="submit" class="primary">${mode === "edit" ? `保存${goalMode ? "目标" : "修改"}` : `创建${noun}`}</button>
                </footer>
            </form>`;
        const form = modal.body.querySelector("form");
        const moduleSelect = form.elements.module_id;
        const goalSelect = form.elements.goal_id;
        const courseSelect = form.elements.course;
        if (goalMode) {
            // 藏起来的同时把值清空，否则隐藏的下拉仍会把旧的课程/关联目标提交回去
            [courseSelect, goalSelect].forEach(select => {
                select.value = "";
                select.closest(".pos-task-field")?.classList.add("is-hidden");
            });
        }
        dateKit?.attach(form, {
            onInvalid: (input, raw) => new Notice(`"${raw}" 没认出来，已还原（可以打 10/15、1015、明天、下周五）`)
        });
        const refreshGoals = selected => setGoalOptions(goalSelect, moduleSelect.value, selected);
        const refreshCourses = selected => setCourseOptions(courseSelect, moduleSelect.value, selected);
        refreshGoals(source.goal_id ?? options.goalId ?? "");
        refreshCourses(source.course ?? options.course ?? "");
        moduleSelect.addEventListener("change", () => {
            refreshGoals("");
            refreshCourses("");
        });
        form.querySelector("[data-task-cancel]").addEventListener("click", modal.close);
        form.addEventListener("submit", async event => {
            event.preventDefault();
            const submit = form.querySelector("button[type='submit']");
            try {
                const payload = taskPayload({
                    title: form.elements.title.value,
                    date: form.elements.date.value,
                    module_id: moduleSelect.value,
                    priority: form.elements.priority.value,
                    course: courseSelect.value,
                    goal_id: goalSelect.value
                });
                submit.disabled = true;
                if (mode === "edit") await taskService.update(source.task_id, payload);
                else await taskService.create({ ...payload, completed: false });
                modal.close();
                new Notice(mode === "edit" ? "任务已更新" : "任务已创建");
                await options.onSaved?.();
            } catch (error) {
                submit.disabled = false;
                new Notice(error.message);
            }
        });
        form.elements.title.focus();
    }

    function taskMenuMarkup(taskId) {
        return `<button type="button" class="pos-task-more" data-task-menu data-task-id="${escapeHtml(taskId)}" aria-label="任务操作">···</button>`;
    }

    function closeTaskMenu() {
        document.querySelector(".pos-task-popover")?.remove();
    }

    async function showTaskMenu(button, taskId, onChanged) {
        closeTaskMenu();
        const menu = document.createElement("div");
        menu.className = "pos-task-popover";
        copyPosPalette(menu);
        menu.innerHTML = `
            <button type="button" data-task-action="edit">编辑</button>
            <button type="button" data-task-action="duplicate">复制</button>
            <button type="button" data-task-action="delete" class="danger">删除</button>`;
        document.body.appendChild(menu);
        const rect = button.getBoundingClientRect();
        menu.style.top = `${rect.bottom + 6}px`;
        menu.style.left = `${Math.max(8, rect.right - menu.offsetWidth)}px`;
        menu.addEventListener("click", async event => {
            const action = event.target.closest("[data-task-action]")?.dataset.taskAction;
            if (!action) return;
            const task = await taskService.findById(taskId);
            closeTaskMenu();
            if (!task) {
                new Notice("任务已不存在");
                return;
            }
            if (action === "edit") {
                await openEditor({ mode: "edit", task, onSaved: onChanged });
            } else if (action === "duplicate") {
                await openEditor({
                    mode: "create",
                    task: { ...task, completed: false },
                    duplicateSource: true,
                    onSaved: onChanged
                });
            } else if (window.confirm(`确定删除任务“${task.title}”吗？`)) {
                await taskService.delete(task.task_id);
                new Notice("任务已删除");
                await onChanged?.();
            }
        });
        window.setTimeout(() => {
            document.addEventListener("click", closeTaskMenu, { once: true });
        }, 0);
    }

    function attachTaskMenus(root, options = {}) {
        root.__personalOsTaskMenuController?.abort();
        const controller = new AbortController();
        root.__personalOsTaskMenuController = controller;
        root.addEventListener("click", event => {
            const button = event.target.closest?.("[data-task-menu]");
            if (!button || !root.contains(button)) return;
            event.preventDefault();
            event.stopPropagation();
            showTaskMenu(button, button.dataset.taskId, options.onChanged);
        }, { signal: controller.signal });
    }

    function addDays(value, days) {
        const date = parseDateKey(value);
        if (!date) return value;
        date.setDate(date.getDate() + Number(days));
        return dateKey(date);
    }

    function isoMonthValue(value = todayKey()) {
        const source = parseDateKey(value) ?? parseDateKey(todayKey());
        return `${source.getFullYear()}-${String(source.getMonth() + 1).padStart(2, "0")}`;
    }

    // 月份筛选：留空 = 不限日期（"全部日期"按钮就是把它清空）
    function monthRangeFromValue(value) {
        const match = String(value ?? "").match(/^(\d{4})-(\d{2})$/);
        if (!match) return null;
        const year = Number(match[1]);
        const month = Number(match[2]) - 1;
        if (month < 0 || month > 11) return null;
        return {
            start: dateKey(new Date(year, month, 1)),
            end: dateKey(new Date(year, month + 1, 0))
        };
    }

    function managerDateLabel(value) {
        const date = parseDateKey(value);
        if (!date) return value || "—";
        const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
        return `${date.getMonth() + 1}/${date.getDate()} ${weekdays[date.getDay()]}`;
    }

    function managerModuleFilterOptions(selectedId) {
        return `
            <option value="" ${selectedId ? "" : "selected"}>全部模块</option>
            ${modules.map(module => `
                <option value="${escapeHtml(module.id)}" ${module.id === selectedId ? "selected" : ""}>
                    ${escapeHtml(module.name)}
                </option>`).join("")}`;
    }

    function managerGoalTitle(task) {
        if (!task.goal_id) return "—";
        return goals.find(goal => goal.id === task.goal_id)?.title ?? task.goal_id;
    }

    function managerCourseFilterOptions(selectedValue) {
        return `
            <option value="" ${selectedValue ? "" : "selected"}>全部分类</option>
            ${allCategoryNames().map(name => `
                <option value="${escapeHtml(name)}" ${name === selectedValue ? "selected" : ""}>
                    ${escapeHtml(name)}
                </option>`).join("")}`;
    }

    function createManagerSheet(modal, title, markup) {
        modal.layer.querySelector(".pos-task-manager-sheet-layer")?.remove();
        const layer = document.createElement("div");
        layer.className = "pos-task-manager-sheet-layer";
        copyPosPalette(layer);
        layer.innerHTML = `
            <section class="pos-task-modal pos-task-manager-sheet" role="dialog" aria-modal="true">
                <header class="pos-task-modal-header">
                    <h2>${escapeHtml(title)}</h2>
                    <button type="button" class="pos-task-modal-close" data-manager-sheet-close aria-label="关闭">×</button>
                </header>
                <div class="pos-task-manager-sheet-body">${markup}</div>
            </section>`;
        modal.layer.appendChild(layer);
        const close = () => layer.remove();
        layer.querySelector("[data-manager-sheet-close]").addEventListener("click", close);
        layer.addEventListener("click", event => {
            if (event.target === layer) close();
        });
        layer.querySelector(".pos-task-manager-sheet").addEventListener("click", event => {
            event.stopPropagation();
        });
        return { layer, body: layer.querySelector(".pos-task-manager-sheet-body"), close };
    }

    async function openManager(options = {}) {
        const defaultModuleId = String(options.moduleId ?? "");
        const defaultDate = String(options.date ?? options.weekStart ?? todayKey());
        const defaultMonth = isoMonthValue(defaultDate);
        const modal = createModal("任务管理", "pos-task-manager-modal");
        let allManagerTasks = await taskService.loadAllTasks();
        let filteredTasks = [];
        const selectedIds = new Set();

        modal.body.innerHTML = `
            <section class="pos-task-manager-filters">
                <label>
                    <span>模块</span>
                    <select data-manager-filter="module_id">${managerModuleFilterOptions(defaultModuleId)}</select>
                </label>
                <label>
                    <span>分类</span>
                    <select data-manager-filter="course">${managerCourseFilterOptions("")}</select>
                </label>
                <label class="pos-task-manager-month-label">
                    <span>月份（留空 = 全部日期）</span>
                    <div class="pos-task-manager-month-row">
                        <input data-manager-filter="month" type="month" value="${escapeHtml(defaultMonth)}">
                        <button type="button" data-manager-range-toggle>全部日期</button>
                    </div>
                </label>
                <label>
                    <span>状态</span>
                    <select data-manager-filter="status">
                        <option value="all">全部</option>
                        <option value="pending">未完成</option>
                        <option value="completed">已完成</option>
                    </select>
                </label>
            </section>
            <section class="pos-task-manager-selection" data-manager-selection hidden></section>
            <section class="pos-task-manager-table">
                <div class="pos-task-manager-head">
                    <label class="pos-task-manager-select-cell">
                        <input type="checkbox" data-manager-select-all aria-label="全选当前筛选结果">
                        <span>批量选择</span>
                    </label>
                    <span>日期</span>
                    <span>任务名称</span>
                    <span>优先级</span>
                    <span>模块</span>
                    <span>分类</span>
                    <span>关联目标</span>
                    <span>完成状态</span>
                </div>
                <div class="pos-task-manager-list" data-manager-list></div>
            </section>
            <footer class="pos-task-manager-footer">
                <span data-manager-result-count></span>
                <button type="button" data-manager-close>关闭</button>
            </footer>`;

        const filterModule = modal.body.querySelector("[data-manager-filter='module_id']");
        const filterCourse = modal.body.querySelector("[data-manager-filter='course']");
        const filterMonth = modal.body.querySelector("[data-manager-filter='month']");
        const rangeToggle = modal.body.querySelector("[data-manager-range-toggle]");
        const filterStatus = modal.body.querySelector("[data-manager-filter='status']");
        const list = modal.body.querySelector("[data-manager-list]");
        const selectionBar = modal.body.querySelector("[data-manager-selection]");
        const resultCount = modal.body.querySelector("[data-manager-result-count]");
        const selectAll = modal.body.querySelector("[data-manager-select-all]");

        function selectedTasks() {
            return allManagerTasks.filter(task => selectedIds.has(task.task_id));
        }

        function syncSelectAll() {
            const selectedVisible = filteredTasks.filter(task => selectedIds.has(task.task_id)).length;
            selectAll.checked = Boolean(filteredTasks.length && selectedVisible === filteredTasks.length);
            selectAll.indeterminate = selectedVisible > 0 && selectedVisible < filteredTasks.length;
            selectAll.disabled = filteredTasks.length === 0;
        }

        function renderSelectionBar() {
            const selected = selectedTasks();
            const moduleIds = new Set(selected.map(task => task.module_id));
            const mixedModules = moduleIds.size > 1;
            selectionBar.hidden = selected.length === 0;
            selectionBar.innerHTML = selected.length ? `
                <div class="pos-task-manager-selection-summary">
                    <strong>已选择 ${selected.length} 项</strong>
                    <button type="button" data-manager-clear-selection>取消选择</button>
                </div>
                <div class="pos-task-manager-bulk-actions">
                    <button type="button" data-manager-bulk="date">调整日期</button>
                    <button type="button" data-manager-bulk="priority">改优先级</button>
                    <button type="button" data-manager-bulk="goal" ${mixedModules ? "disabled" : ""}>改关联目标</button>
                    <button type="button" data-manager-bulk="course">改分类</button>
                    <button type="button" data-manager-bulk="edit">逐条编辑</button>
                    <button type="button" class="danger" data-manager-bulk="delete">删除</button>
                </div>
                ${mixedModules ? `<small class="pos-task-manager-hint">请选择同一模块的任务后批量修改关联目标。</small>` : ""}
            ` : "";
            syncSelectAll();
        }

        function managerRow(task) {
            return `
                <div class="pos-task-manager-row" data-manager-task="${escapeHtml(task.task_id)}">
                    <label class="pos-task-manager-select-cell">
                        <input type="checkbox" data-manager-select-task ${selectedIds.has(task.task_id) ? "checked" : ""} aria-label="选择任务：${escapeHtml(task.title)}">
                        <span aria-hidden="true"></span>
                    </label>
                    <span class="pos-task-manager-date">${escapeHtml(managerDateLabel(task.date))}</span>
                    <strong class="pos-task-manager-title">${escapeHtml(task.title)}</strong>
                    <span class="pos-task-manager-priority priority-${escapeHtml(String(task.priority).toLowerCase())}">${escapeHtml(task.priority)}</span>
                    <span>${escapeHtml(moduleById.get(task.module_id)?.name ?? task.module ?? task.module_id)}</span>
                    <span class="pos-task-manager-course">${escapeHtml(task.course || "—")}</span>
                    <span class="pos-task-manager-goal">${escapeHtml(managerGoalTitle(task))}</span>
                    <span class="pos-task-manager-status ${task.completed ? "is-completed" : "is-pending"}">${task.completed ? "已完成" : "未完成"}</span>
                </div>`;
        }

        function renderList() {
            const range = monthRangeFromValue(filterMonth.value);
            filteredTasks = allManagerTasks.filter(task =>
                (!filterModule.value || task.module_id === filterModule.value)
                && (!filterCourse.value || task.course === filterCourse.value)
                && (!range || (task.date >= range.start && task.date <= range.end))
                && (filterStatus.value === "all"
                    || (filterStatus.value === "completed" ? task.completed : !task.completed))
            );
            list.innerHTML = filteredTasks.length
                ? filteredTasks.map(managerRow).join("")
                : `<div class="pos-task-empty">当前筛选范围没有任务</div>`;
            resultCount.textContent = `${range ? `${range.start.slice(0, 7)} 月` : "全部日期"} · ${filteredTasks.length} 项`;
            rangeToggle.textContent = range ? "全部日期" : "回到本月";
            rangeToggle.classList.toggle("is-active", !range);
            renderSelectionBar();
        }

        async function refreshAfterChange(message) {
            allManagerTasks = await taskService.loadAllTasks();
            selectedIds.clear();
            renderList();
            if (message) new Notice(message);
            await options.onSaved?.();
        }

        function dateDraftSheet(tasks) {
            const drafts = new Map(tasks.map(task => [task.task_id, task.date]));
            const sheet = createManagerSheet(modal, `调整 ${tasks.length} 个任务的日期`, `
                <section class="pos-task-date-tools">
                    <button type="button" data-date-shift="1">＋1 天</button>
                    <button type="button" data-date-shift="7">移到下周</button>
                    <label>
                        <span>统一日期</span>
                        <input type="date" data-manager-uniform-date>
                    </label>
                    <button type="button" data-manager-apply-uniform>应用统一日期</button>
                </section>
                <div class="pos-task-date-draft-head">
                    <span>任务名称</span><span>原日期</span><span>新日期</span>
                </div>
                <div class="pos-task-date-drafts">
                    ${tasks.map(task => `
                        <div class="pos-task-date-draft-row" data-date-draft="${escapeHtml(task.task_id)}">
                            <strong>${escapeHtml(task.title)}</strong>
                            <span>${escapeHtml(managerDateLabel(task.date))}</span>
                            <label>
                                <input type="date" value="${escapeHtml(task.date)}" data-date-draft-input>
                                <small data-date-draft-label>${escapeHtml(managerDateLabel(task.date))}</small>
                            </label>
                        </div>`).join("")}
                </div>
                <footer class="pos-task-modal-actions">
                    <button type="button" data-manager-sheet-close-button>取消</button>
                    <button type="button" class="primary" data-manager-apply-dates>应用修改</button>
                </footer>`);

            function setDraft(taskId, value) {
                drafts.set(taskId, value);
                const row = sheet.body.querySelector(`[data-date-draft="${CSS.escape(taskId)}"]`);
                row.querySelector("[data-date-draft-input]").value = value;
                row.querySelector("[data-date-draft-label]").textContent = managerDateLabel(value);
            }

            sheet.body.addEventListener("input", event => {
                const row = event.target.closest?.("[data-date-draft]");
                if (!row || !event.target.matches("[data-date-draft-input]")) return;
                drafts.set(row.dataset.dateDraft, event.target.value);
                row.querySelector("[data-date-draft-label]").textContent = managerDateLabel(event.target.value);
            });
            sheet.body.addEventListener("click", async event => {
                if (event.target.closest("[data-manager-sheet-close-button]")) return sheet.close();
                const shift = event.target.closest("[data-date-shift]");
                if (shift) {
                    for (const task of tasks) setDraft(task.task_id, addDays(task.date, Number(shift.dataset.dateShift)));
                    return;
                }
                if (event.target.closest("[data-manager-apply-uniform]")) {
                    const value = sheet.body.querySelector("[data-manager-uniform-date]").value;
                    if (!parseDateKey(value)) return new Notice("请选择有效的统一日期");
                    for (const task of tasks) setDraft(task.task_id, value);
                    return;
                }
                const apply = event.target.closest("[data-manager-apply-dates]");
                if (!apply) return;
                if ([...drafts.values()].some(value => !parseDateKey(value))) {
                    return new Notice("请检查每一条任务的新日期");
                }
                apply.disabled = true;
                try {
                    for (const task of tasks) {
                        const nextDate = drafts.get(task.task_id);
                        if (nextDate !== task.date) await taskService.move(task.task_id, nextDate);
                    }
                    sheet.close();
                    await refreshAfterChange(`已调整 ${tasks.length} 个任务的日期`);
                } catch (error) {
                    apply.disabled = false;
                    new Notice(error.message);
                }
            });
        }

        function prioritySheet(tasks) {
            const sheet = createManagerSheet(modal, `修改 ${tasks.length} 个任务的优先级`, `
                <label class="pos-task-field">
                    <span>新的优先级</span>
                    <select data-manager-bulk-priority>${priorityOptions(tasks[0]?.priority ?? "P1")}</select>
                </label>
                <footer class="pos-task-modal-actions">
                    <button type="button" data-manager-sheet-close-button>取消</button>
                    <button type="button" class="primary" data-manager-apply-priority>应用修改</button>
                </footer>`);
            sheet.body.addEventListener("click", async event => {
                if (event.target.closest("[data-manager-sheet-close-button]")) return sheet.close();
                const apply = event.target.closest("[data-manager-apply-priority]");
                if (!apply) return;
                apply.disabled = true;
                try {
                    const priority = sheet.body.querySelector("[data-manager-bulk-priority]").value;
                    for (const task of tasks) await taskService.update(task.task_id, { priority });
                    sheet.close();
                    await refreshAfterChange(`已修改 ${tasks.length} 个任务的优先级`);
                } catch (error) {
                    apply.disabled = false;
                    new Notice(error.message);
                }
            });
        }

        function courseSheet(tasks) {
            // 选项 = 这批任务所在模块的分类并集（学校模块就是课程）
            const moduleIds = [...new Set(tasks.map(task => task.module_id))];
            const names = [...new Set(moduleIds.flatMap(id => categoryNamesOf(id)))];
            const currentCourses = new Set(tasks.map(task => task.course || ""));
            const currentCourse = currentCourses.size === 1 ? tasks[0].course : "";
            const sheet = createManagerSheet(modal, `修改 ${tasks.length} 个任务的分类`, `
                <label class="pos-task-field">
                    <span>分类</span>
                    <select data-manager-bulk-course>${names.length
                        ? optionList(names, currentCourse, "不关联分类")
                        : `<option value="">这些模块都没配分类</option>`}</select>
                </label>
                <small class="pos-task-manager-hint">分类清单来自模块注册表的 subcategories；NJU学习 用的是知识库里的课程名。</small>
                <footer class="pos-task-modal-actions">
                    <button type="button" data-manager-sheet-close-button>取消</button>
                    <button type="button" class="primary" data-manager-apply-course>应用修改</button>
                </footer>`);
            sheet.body.addEventListener("click", async event => {
                if (event.target.closest("[data-manager-sheet-close-button]")) return sheet.close();
                const apply = event.target.closest("[data-manager-apply-course]");
                if (!apply) return;
                apply.disabled = true;
                try {
                    const course = sheet.body.querySelector("[data-manager-bulk-course]").value;
                    let done = 0;
                    let skipped = 0;
                    for (const task of tasks) {
                        // 这个分类不属于该任务的模块就跳过，别把"EE科研"挂到 NJU学习 上
                        if (course && !categoryNamesOf(task.module_id).includes(course)) { skipped += 1; continue; }
                        await taskService.update(task.task_id, { course });
                        done += 1;
                    }
                    sheet.close();
                    await refreshAfterChange(`已修改 ${done} 个任务的分类${skipped ? `，${skipped} 个模块不匹配已跳过` : ""}`);
                } catch (error) {
                    apply.disabled = false;
                    new Notice(error.message);
                }
            });
        }

        function goalSheet(tasks) {
            const moduleId = tasks[0]?.module_id ?? "";
            const module = moduleById.get(moduleId);
            const currentGoalIds = new Set(tasks.map(task => task.goal_id ?? ""));
            const currentGoalId = currentGoalIds.size === 1 ? (tasks[0].goal_id ?? "") : "";
            const sheet = createManagerSheet(modal, `修改 ${tasks.length} 个任务的关联目标`, `
                <label class="pos-task-field">
                    <span>${escapeHtml(module?.name ?? moduleId)} · 关联目标</span>
                    <select data-manager-bulk-goal>${goalOptionsHtml(moduleId, currentGoalId)}</select>
                </label>
                <footer class="pos-task-modal-actions">
                    <button type="button" data-manager-sheet-close-button>取消</button>
                    <button type="button" class="primary" data-manager-apply-goal>应用修改</button>
                </footer>`);
            sheet.body.addEventListener("click", async event => {
                if (event.target.closest("[data-manager-sheet-close-button]")) return sheet.close();
                const apply = event.target.closest("[data-manager-apply-goal]");
                if (!apply) return;
                const goalId = sheet.body.querySelector("[data-manager-bulk-goal]").value;
                apply.disabled = true;
                try {
                    for (const task of tasks) await taskService.update(task.task_id, { goal_id: goalId });
                    sheet.close();
                    await refreshAfterChange(`已修改 ${tasks.length} 个任务的关联目标`);
                } catch (error) {
                    apply.disabled = false;
                    new Notice(error.message);
                }
            });
        }

        function editDraftSheet(tasks) {
            const sheet = createManagerSheet(modal, `逐条编辑 ${tasks.length} 个任务`, `
                <div class="pos-task-edit-draft-head">
                    <span>日期</span><span>任务名称</span><span>模块</span><span>分类</span><span>优先级</span><span>关联目标</span>
                </div>
                <div class="pos-task-edit-drafts">
                    ${tasks.map(task => `
                        <div class="pos-task-edit-draft-row" data-edit-draft="${escapeHtml(task.task_id)}">
                            <input type="date" data-edit-field="date" value="${escapeHtml(task.date)}" aria-label="日期">
                            <input type="text" data-edit-field="title" value="${escapeHtml(task.title)}" aria-label="任务名称">
                            <select data-edit-field="module_id" aria-label="模块">${moduleOptions(task.module_id)}</select>
                            <select data-edit-field="course" aria-label="分类"></select>
                            <select data-edit-field="priority" aria-label="优先级">${priorityOptions(task.priority)}</select>
                            <select data-edit-field="goal_id" aria-label="关联目标"></select>
                        </div>`).join("")}
                </div>
                <footer class="pos-task-modal-actions">
                    <button type="button" data-manager-sheet-close-button>取消</button>
                    <button type="button" class="primary" data-manager-save-all>保存全部</button>
                </footer>`);
            for (const task of tasks) {
                const row = sheet.body.querySelector(`[data-edit-draft="${CSS.escape(task.task_id)}"]`);
                const moduleSelect = row.querySelector("[data-edit-field='module_id']");
                const goalSelect = row.querySelector("[data-edit-field='goal_id']");
                const courseSelect = row.querySelector("[data-edit-field='course']");
                setGoalOptions(goalSelect, task.module_id, task.goal_id);
                setCourseOptions(courseSelect, task.module_id, task.course);
                moduleSelect.addEventListener("change", () => {
                    setGoalOptions(goalSelect, moduleSelect.value, "");
                    setCourseOptions(courseSelect, moduleSelect.value, "");
                });
            }
            sheet.body.addEventListener("click", async event => {
                if (event.target.closest("[data-manager-sheet-close-button]")) return sheet.close();
                const save = event.target.closest("[data-manager-save-all]");
                if (!save) return;
                try {
                    const updates = tasks.map(task => {
                        const row = sheet.body.querySelector(`[data-edit-draft="${CSS.escape(task.task_id)}"]`);
                        return {
                            taskId: task.task_id,
                            payload: taskPayload({
                                date: row.querySelector("[data-edit-field='date']").value,
                                title: row.querySelector("[data-edit-field='title']").value,
                                module_id: row.querySelector("[data-edit-field='module_id']").value,
                                course: row.querySelector("[data-edit-field='course']").value,
                                priority: row.querySelector("[data-edit-field='priority']").value,
                                goal_id: row.querySelector("[data-edit-field='goal_id']").value
                            })
                        };
                    });
                    save.disabled = true;
                    for (const update of updates) await taskService.update(update.taskId, update.payload);
                    sheet.close();
                    await refreshAfterChange(`已保存 ${updates.length} 个任务`);
                } catch (error) {
                    save.disabled = false;
                    new Notice(error.message);
                }
            });
        }

        for (const filter of [filterModule, filterCourse, filterMonth, filterStatus]) {
            filter.addEventListener("change", () => {
                selectedIds.clear();
                renderList();
            });
        }
        // 月历筛选的"全部日期"开关：清空月份输入框 = 不限时间，再点一次回到本月
        rangeToggle.addEventListener("click", () => {
            filterMonth.value = monthRangeFromValue(filterMonth.value) ? "" : defaultMonth;
            selectedIds.clear();
            renderList();
        });
        modal.body.querySelector("[data-manager-close]").addEventListener("click", modal.close);
        modal.body.addEventListener("change", event => {
            if (event.target === selectAll) {
                for (const task of filteredTasks) {
                    if (selectAll.checked) selectedIds.add(task.task_id);
                    else selectedIds.delete(task.task_id);
                }
                for (const checkbox of list.querySelectorAll("[data-manager-select-task]")) {
                    checkbox.checked = selectAll.checked;
                }
                renderSelectionBar();
                return;
            }
            const checkbox = event.target.closest?.("[data-manager-select-task]");
            if (!checkbox) return;
            const taskId = checkbox.closest("[data-manager-task]").dataset.managerTask;
            if (checkbox.checked) selectedIds.add(taskId);
            else selectedIds.delete(taskId);
            renderSelectionBar();
        });
        modal.body.addEventListener("click", async event => {
            if (event.target.closest("[data-manager-clear-selection]")) {
                selectedIds.clear();
                renderList();
                return;
            }
            const action = event.target.closest?.("[data-manager-bulk]")?.dataset.managerBulk;
            if (!action) return;
            const tasks = selectedTasks();
            if (!tasks.length) return;
            if (action === "date") return dateDraftSheet(tasks);
            if (action === "priority") return prioritySheet(tasks);
            if (action === "goal") {
                if (new Set(tasks.map(task => task.module_id)).size > 1) {
                    return new Notice("请选择同一模块的任务后批量修改关联目标");
                }
                return goalSheet(tasks);
            }
            if (action === "course") return courseSheet(tasks);
            if (action === "edit") return editDraftSheet(tasks);
            if (action === "delete" && window.confirm(`确认删除已选择的 ${tasks.length} 个任务？`)) {
                try {
                    await taskService.deleteMany(tasks.map(task => task.task_id));
                    await refreshAfterChange(`已删除 ${tasks.length} 个任务`);
                } catch (error) {
                    new Notice(error.message);
                }
            }
        });
        renderList();
    }

    async function openBatchPlanner(options = {}) {
        const defaultModuleId = String(options.moduleId ?? modules[0]?.id ?? "");
        const defaultDate = String(options.date ?? todayKey());
        const modal = createModal("批量规划任务", "pos-task-batch-modal");
        let drafts = [];
        let draftSequence = 0;
        let calendarMonth = new Date(`${defaultDate.slice(0, 7)}-01T00:00:00`);
        const selectedCalendarDates = new Set();

        modal.body.innerHTML = `
            <section class="pos-batch-defaults">
                <label><span>默认模块</span><select data-batch-default="module_id">${moduleOptions(defaultModuleId)}</select></label>
                <label><span>默认分类</span><select data-batch-default="course"></select></label>
                <label><span>默认关联目标</span><select data-batch-default="goal_id"></select></label>
                <label><span>默认优先级</span><select data-batch-default="priority">${priorityOptions("P1")}</select></label>
            </section>
            <section class="pos-batch-planning-grid">
                <div class="pos-batch-generator pos-batch-date-section">
                    <strong>日期选择</strong>
                    <div class="pos-batch-calendar-toolbar">
                        <button type="button" data-calendar-shift="-1">‹</button>
                        <span data-calendar-title></span>
                        <button type="button" data-calendar-shift="1">›</button>
                    </div>
                    <div class="pos-batch-calendar" data-batch-calendar></div>
                    <div class="pos-batch-selected-summary" data-batch-selected-summary>尚未选择日期</div>
                </div>
                <div class="pos-batch-generator pos-batch-task-section">
                    <strong>添加任务</strong>
                    <textarea data-batch-name-lines placeholder="点击输入"></textarea>
                    <small>每行一个任务，按所选日期从早到晚依次对应。</small>
                    <div class="pos-batch-match-message" data-batch-match-message></div>
                    <button type="button" class="primary" data-batch-generate-drafts>生成任务草稿</button>
                </div>
            </section>
            <section class="pos-batch-drafts">
                <div class="pos-batch-section-title"><strong>任务草稿表</strong><span data-batch-count>0 条</span></div>
                <div class="pos-batch-table" data-batch-table></div>
            </section>
            <footer class="pos-task-modal-actions">
                <button type="button" data-batch-cancel>取消</button>
                <button type="button" class="primary" data-batch-create>创建任务</button>
            </footer>`;

        const defaultModule = modal.body.querySelector("[data-batch-default='module_id']");
        const defaultCourse = modal.body.querySelector("[data-batch-default='course']");
        const defaultGoal = modal.body.querySelector("[data-batch-default='goal_id']");
        const defaultPriority = modal.body.querySelector("[data-batch-default='priority']");
        const table = modal.body.querySelector("[data-batch-table]");

        function refreshDefaultGoals(selected = "") {
            setGoalOptions(defaultGoal, defaultModule.value, selected);
        }

        function refreshDefaultCourses(selected = "") {
            setCourseOptions(defaultCourse, defaultModule.value, selected);
        }

        function defaultDraft(date = defaultDate, title = "") {
            return {
                local_id: `draft-${++draftSequence}`,
                date,
                title,
                module_id: defaultModule.value,
                course: defaultCourse.value,
                priority: defaultPriority.value,
                goal_id: defaultGoal.value
            };
        }

        function rowMarkup(draft) {
            return `
                <div class="pos-batch-row" data-draft-id="${draft.local_id}">
                    <input data-draft-field="date" type="date" value="${escapeHtml(draft.date)}" aria-label="日期">
                    <input data-draft-field="title" type="text" value="${escapeHtml(draft.title)}" placeholder="任务名称" aria-label="任务名称">
                    <select data-draft-field="priority" aria-label="优先级">${priorityOptions(draft.priority)}</select>
                    <select data-draft-field="module_id" aria-label="模块">${moduleOptions(draft.module_id)}</select>
                    <select data-draft-field="course" aria-label="分类"></select>
                    <select data-draft-field="goal_id" aria-label="关联目标"></select>
                    <button type="button" data-draft-delete aria-label="删除草稿行">×</button>
                </div>`;
        }

        function renderDrafts() {
            table.innerHTML = drafts.length
                ? drafts.map(rowMarkup).join("")
                : `<div class="pos-task-empty">还没有草稿行</div>`;
            modal.body.querySelector("[data-batch-count]").textContent = `${drafts.length} 条`;
            for (const draft of drafts) {
                const row = table.querySelector(`[data-draft-id="${draft.local_id}"]`);
                setGoalOptions(row.querySelector("[data-draft-field='goal_id']"), draft.module_id, draft.goal_id);
                setCourseOptions(row.querySelector("[data-draft-field='course']"), draft.module_id, draft.course);
            }
        }

        function renderCalendar() {
            const year = calendarMonth.getFullYear();
            const month = calendarMonth.getMonth();
            modal.body.querySelector("[data-calendar-title]").textContent = `${year}年${month + 1}月`;
            const firstOffset = (new Date(year, month, 1).getDay() + 6) % 7;
            const lastDay = new Date(year, month + 1, 0).getDate();
            const days = [];
            for (let index = 0; index < firstOffset; index++) days.push(`<span></span>`);
            for (let day = 1; day <= lastDay; day++) {
                const key = dateKey(new Date(year, month, day));
                days.push(`<button type="button" data-calendar-date="${key}" class="${selectedCalendarDates.has(key) ? "is-selected" : ""}">${day}</button>`);
            }
            modal.body.querySelector("[data-batch-calendar]").innerHTML = `
                ${["一", "二", "三", "四", "五", "六", "日"].map(label => `<strong>${label}</strong>`).join("")}
                ${days.join("")}`;
            renderSelectedDates();
        }

        function renderSelectedDates() {
            const selected = [...selectedCalendarDates].sort();
            const summary = modal.body.querySelector("[data-batch-selected-summary]");
            summary.innerHTML = selected.length
                ? `<strong>已选择 ${selected.length} 个日期：</strong><span>${selected.map(value => {
                    const date = parseDateKey(value);
                    return `${date.getMonth() + 1}/${date.getDate()}`;
                }).join("、")}</span>`
                : "尚未选择日期";
        }

        function setMatchMessage(message = "", isError = false) {
            const element = modal.body.querySelector("[data-batch-match-message]");
            element.textContent = message;
            element.classList.toggle("is-error", isError);
        }

        function collectDraftRows() {
            for (const row of table.querySelectorAll("[data-draft-id]")) {
                const draft = drafts.find(item => item.local_id === row.dataset.draftId);
                if (!draft) continue;
                for (const field of ["date", "title", "priority", "module_id", "course", "goal_id"]) {
                    draft[field] = row.querySelector(`[data-draft-field="${field}"]`).value;
                }
            }
        }

        refreshDefaultGoals(options.goalId ?? "");
        refreshDefaultCourses(options.course ?? "");
        renderCalendar();
        renderDrafts();

        defaultModule.addEventListener("change", () => {
            refreshDefaultGoals("");
            refreshDefaultCourses("");
        });
        modal.body.querySelector("[data-batch-cancel]").addEventListener("click", modal.close);
        modal.body.querySelector(".pos-batch-calendar-toolbar").addEventListener("click", event => {
            const shift = event.target.closest("[data-calendar-shift]");
            if (shift) {
                calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + Number(shift.dataset.calendarShift), 1);
                renderCalendar();
            }
        });
        modal.body.querySelector("[data-batch-calendar]").addEventListener("click", event => {
            const day = event.target.closest("[data-calendar-date]");
            if (!day) return;
            if (selectedCalendarDates.has(day.dataset.calendarDate)) selectedCalendarDates.delete(day.dataset.calendarDate);
            else selectedCalendarDates.add(day.dataset.calendarDate);
            setMatchMessage("");
            renderCalendar();
        });
        modal.body.querySelector("[data-batch-name-lines]").addEventListener("input", () => {
            setMatchMessage("");
        });
        modal.body.querySelector("[data-batch-generate-drafts]").addEventListener("click", () => {
            const dates = [...selectedCalendarDates].sort();
            const names = modal.body.querySelector("[data-batch-name-lines]").value
                .split(/\r?\n/).map(line => line.trim()).filter(Boolean);
            if (!dates.length && !names.length) {
                setMatchMessage("请选择日期并输入多行任务。", true);
                return;
            }
            if (dates.length !== names.length) {
                setMatchMessage(
                    `已选择 ${dates.length} 个日期，但输入了 ${names.length} 条任务，请调整后再生成草稿。`,
                    true
                );
                return;
            }
            drafts = dates.map((date, index) => defaultDraft(date, names[index]));
            renderDrafts();
            setMatchMessage(`已生成 ${drafts.length} 条任务草稿。`);
        });
        table.addEventListener("change", event => {
            const row = event.target.closest("[data-draft-id]");
            if (!row) return;
            const draft = drafts.find(item => item.local_id === row.dataset.draftId);
            if (!draft) return;
            const field = event.target.dataset.draftField;
            if (field) draft[field] = event.target.value;
            if (field === "module_id") {
                const goalSelect = row.querySelector("[data-draft-field='goal_id']");
                setGoalOptions(goalSelect, draft.module_id, "");
                draft.goal_id = goalSelect.value;
                const courseSelect = row.querySelector("[data-draft-field='course']");
                setCourseOptions(courseSelect, draft.module_id, "");
                draft.course = courseSelect.value;
            }
        });
        table.addEventListener("input", event => {
            const row = event.target.closest("[data-draft-id]");
            const draft = drafts.find(item => item.local_id === row?.dataset.draftId);
            if (draft && event.target.dataset.draftField) draft[event.target.dataset.draftField] = event.target.value;
        });
        table.addEventListener("click", event => {
            const remove = event.target.closest("[data-draft-delete]");
            if (!remove) return;
            const row = remove.closest("[data-draft-id]");
            drafts = drafts.filter(item => item.local_id !== row.dataset.draftId);
            renderDrafts();
        });
        modal.body.querySelector("[data-batch-create]").addEventListener("click", async event => {
            collectDraftRows();
            if (!drafts.length) return new Notice("请先生成任务草稿");
            const button = event.currentTarget;
            button.disabled = true;
            try {
                const payloads = drafts.map(taskPayload);
                await taskService.batchCreate(payloads);
                modal.close();
                new Notice(`已创建 ${payloads.length} 条任务`);
                await options.onSaved?.();
            } catch (error) {
                button.disabled = false;
                new Notice(error.message);
            }
        });
    }

    return Object.freeze({
        openEditor,
        openBatchPlanner,
        openManager,
        attachTaskMenus,
        taskMenuMarkup
    });
})
