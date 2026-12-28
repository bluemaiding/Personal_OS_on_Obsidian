const DATA_FOLDER = "99 System/Module Registry";
const MODULE_ROOT = "02 Modules";
const TASK_SERVICE_PATH = "99 System/Services/task-service.js";
const ICON_DATA_PATH = "99 System/Assets/Lucide/package/icon-nodes.json";

function moduleFolder(moduleId) {
    return `${MODULE_ROOT}/${moduleId}`;
}

function resourceFolder(moduleId) {
    return `${moduleFolder(moduleId)}/Resources`;
}

function modulePagePath(moduleId, name) {
    return `${moduleFolder(moduleId)}/${name}`;
}

async function ensureFolderPath(path) {
    let current = "";
    for (const segment of String(path).split("/").filter(Boolean)) {
        current = current ? `${current}/${segment}` : segment;
        if (!app.vault.getAbstractFileByPath(current)) {
            await app.vault.createFolder(current);
        }
    }
}

async function loadLocalIconApi() {
    if (window.personalOsLocalIconApi) return window.personalOsLocalIconApi;
    try {
        const iconNodes = JSON.parse(
            await app.vault.adapter.read(ICON_DATA_PATH)
        );
        const api = {
            getIconIds: () => Object.keys(iconNodes),
            setIcon: (element, iconId) => {
                const nodes = iconNodes[iconId];
                if (!nodes) throw new Error(`Unknown icon: ${iconId}`);
                const namespace = "http://www.w3.org/2000/svg";
                const svg = document.createElementNS(namespace, "svg");
                for (const [key, value] of Object.entries({
                    viewBox: "0 0 24 24",
                    fill: "none",
                    stroke: "currentColor",
                    "stroke-width": "2",
                    "stroke-linecap": "round",
                    "stroke-linejoin": "round",
                    "aria-hidden": "true"
                })) svg.setAttribute(key, value);
                for (const [tag, attributes] of nodes) {
                    const child = document.createElementNS(namespace, tag);
                    for (const [key, value] of Object.entries(attributes)) {
                        child.setAttribute(key, value);
                    }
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

const obsidianApi = await loadLocalIconApi();
const setObsidianIcon = obsidianApi.setIcon;
const taskServiceFactory = new Function(
    `return ${await app.vault.adapter.read(TASK_SERVICE_PATH)}`
)();
const taskService = taskServiceFactory(app);
const availableIconIds = typeof obsidianApi.getIconIds === "function"
    ? obsidianApi.getIconIds().slice().sort((a, b) => a.localeCompare(b))
    : [
        "blocks", "book-open", "briefcase-business", "calendar-days",
        "circle-dollar-sign", "dumbbell", "flask-conical", "graduation-cap",
        "heart-pulse", "landmark", "languages", "lightbulb", "microscope",
        "notebook-tabs", "palette", "sparkles", "target", "wallet-cards"
    ];

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function asBoolean(value, fallback = false) {
    if (value === undefined || value === null || value === "") return fallback;
    return value === true || String(value).toLowerCase() === "true";
}

function applyIcon(element, iconId, fallback = "◫") {
    if (!element) return;
    element.empty();
    if (iconId && typeof setObsidianIcon === "function") {
        try {
            setObsidianIcon(element, iconId);
        } catch (error) {
            element.setText(fallback || "◫");
        }
    } else {
        element.setText(fallback || "◫");
    }
}

function hydrateIcons(scope = dv.container) {
    for (const element of scope.querySelectorAll("[data-lucide-icon]")) {
        applyIcon(
            element,
            element.dataset.lucideIcon,
            element.dataset.iconFallback
        );
    }
}

function loadModules() {
    return app.vault.getMarkdownFiles()
        .filter(file => file.path.startsWith(`${DATA_FOLDER}/`))
        .map(file => {
            const data = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
            return {
                id: String(data.id ?? file.basename),
                name: String(data.name ?? file.basename),
                icon: String(data.icon ?? "◫"),
                icon_id: String(data.icon_id ?? ""),
                order: Number(data.order) || 0,
                enabled: asBoolean(data.enabled, true),
                page: String(data.page ?? ""),
                is_temporary: asBoolean(data.is_temporary, false),
                managed_page: asBoolean(data.managed_page, false),
                path: file.path
            };
        })
        .filter(module => module.id && module.name)
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "zh-CN"));
}

function modulePageTemplate(module) {
    return `---\ncssclasses:\n  - personal-dashboard\nmodule_id: ${module.id}\nmodule: ${module.name}\n---\n\n\`\`\`dataviewjs\nawait dv.view(\n  "99 System/Views/Module",\n  { module_id: "${module.id}" }\n);\n\`\`\`\n`;
}

async function rewriteDisplayName(moduleId, oldName, newName) {
    if (!oldName || oldName === newName) return;

    // 目标已经不再是模块目录下的文件（目标是带 [kind:: goal] 的任务），
    // 所以改名只需要走任务库，不用再回去刷 Goals/*.md 的 frontmatter。
    await taskService.renameModule(moduleId, newName);
}

async function collectReferences(module) {
    const tasks = (await taskService.loadAllTasks()).filter(task =>
        task.module_id === module.id
        || (!task.module_id && task.module === module.name)
    );

    const resources = app.vault.getFiles().filter(file =>
        file.path.startsWith(`${resourceFolder(module.id)}/`)
        && file.name.toLowerCase() !== "readme.md"
    );

    const moduleFiles = app.vault.getFiles().filter(file =>
        file.path.startsWith(`${moduleFolder(module.id)}/`)
    );

    return { tasks, resources, moduleFiles };
}

let modules = loadModules();
let editingId = "";
let draggingModuleId = "";
let dragStartOrder = [];
let reorderInProgress = false;

dv.container.classList.add("module-center-host");
dv.container.innerHTML = `
<div class="module-center-shell">
    <header class="module-center-header">
        <div>
            <span class="module-center-eyebrow">PERSONAL OS · MODULE REGISTRY</span>
            <h1>模块中心</h1>
            <p>统一管理模块入口、显示名称与启用状态；拖动列表左侧手柄即可调整顺序。</p>
        </div>
        <button type="button" id="module-center-create">＋ 新增模块</button>
    </header>

    <section class="module-center-editor" hidden>
        <div class="module-center-editor-title">
            <strong id="module-editor-heading">新增模块</strong>
            <button type="button" id="module-editor-close" aria-label="关闭">×</button>
        </div>
        <div class="module-center-form">
            <label>稳定 ID
                <input id="module-form-id" type="text" placeholder="例如 language">
            </label>
            <label>显示名称
                <input id="module-form-name" type="text" placeholder="例如 语言">
            </label>
            <label class="module-center-icon-field">图标
                <button type="button" id="module-icon-trigger" class="module-icon-trigger">
                    <span id="module-icon-preview" class="module-icon-preview-svg"></span>
                    <span id="module-icon-current-name" class="module-icon-current-name">选择图标</span>
                </button>
                <input id="module-form-icon-id" type="hidden">
                <input id="module-form-icon" type="hidden" value="◫">
            </label>
            <label class="module-form-toggle">
                <input id="module-form-enabled" type="checkbox" checked> 创建后启用
            </label>
            <div class="module-center-form-actions">
                <button type="button" id="module-form-cancel">取消</button>
                <button type="button" id="module-form-save" class="primary">保存模块</button>
            </div>
            <div class="module-icon-picker" id="module-icon-picker" hidden>
                <div class="module-icon-picker-toolbar">
                    <input id="module-icon-search" type="search" placeholder="搜索全部 Obsidian 图标，例如 book、calendar、language">
                    <span id="module-icon-picker-count" class="module-icon-picker-count"></span>
                </div>
                <div id="module-icon-grid" class="module-icon-grid"></div>
            </div>
        </div>
    </section>

    <section class="module-center-summary" id="module-center-summary"></section>
    <section class="module-center-list" id="module-center-list"></section>
</div>`;

const editor = dv.container.querySelector(".module-center-editor");
const list = dv.container.querySelector("#module-center-list");
const iconPicker = dv.container.querySelector("#module-icon-picker");
const iconGrid = dv.container.querySelector("#module-icon-grid");

function setSelectedIcon(iconId = "", fallback = "◫") {
    dv.container.querySelector("#module-form-icon-id").value = iconId;
    dv.container.querySelector("#module-form-icon").value = fallback || "◫";
    dv.container.querySelector("#module-icon-current-name").textContent =
        iconId || `${fallback || "◫"} · 旧版 Emoji`;
    applyIcon(
        dv.container.querySelector("#module-icon-preview"),
        iconId,
        fallback
    );
}

function renderIconPicker(query = "") {
    const keyword = query.trim().toLowerCase();
    const matches = keyword
        ? availableIconIds.filter(iconId => iconId.toLowerCase().includes(keyword))
        : availableIconIds;
    const visible = matches.slice(0, keyword ? 500 : 240);
    const selected = dv.container.querySelector("#module-form-icon-id").value;

    dv.container.querySelector("#module-icon-picker-count").textContent =
        keyword
            ? `${matches.length} 个匹配图标`
            : `共 ${availableIconIds.length} 个图标，显示前 ${visible.length} 个`;
    iconGrid.innerHTML = visible.map(iconId => `
        <button type="button"
                class="module-icon-option ${iconId === selected ? "is-selected" : ""}"
                data-icon-option="${escapeHtml(iconId)}"
                title="${escapeHtml(iconId)}">
            <span class="module-icon-option-svg" data-lucide-icon="${escapeHtml(iconId)}"></span>
        </button>`).join("");
    hydrateIcons(iconGrid);
}

function render() {
    modules = loadModules();
    const enabledCount = modules.filter(module => module.enabled).length;
    dv.container.querySelector("#module-center-summary").innerHTML = `
        <span><strong>${modules.length}</strong> 个注册模块</span>
        <span><strong>${enabledCount}</strong> 个已启用</span>
        <span><strong>${modules.length - enabledCount}</strong> 个已停用</span>
        <span class="module-center-sort-hint">↕ 拖拽手柄调整模块顺序</span>`;

    list.innerHTML = modules.length ? modules.map(module => `
        <article class="module-center-row ${module.enabled ? "is-enabled" : "is-disabled"}"
                 data-module-id="${escapeHtml(module.id)}">
            <button type="button"
                    class="module-drag-handle"
                    data-module-drag-handle
                    draggable="true"
                    aria-label="拖动调整${escapeHtml(module.name)}的顺序"
                    title="拖动调整顺序">⠿</button>
            <div class="module-center-identity">
                <span class="module-center-icon module-center-icon-svg"
                      data-lucide-icon="${escapeHtml(module.icon_id)}"
                      data-icon-fallback="${escapeHtml(module.icon)}">${escapeHtml(module.icon)}</span>
                <div>
                    <strong>${escapeHtml(module.name)}</strong>
                    <small>${escapeHtml(module.id)}</small>
                </div>
            </div>
            <div class="module-center-page" title="${escapeHtml(module.page)}">
                ${escapeHtml(module.page || "无页面入口")}
            </div>
            <span class="module-center-status">${module.enabled ? "已启用" : "已停用"}</span>
            <div class="module-center-actions">
                <button type="button" data-module-action="open" ${module.page ? "" : "disabled"}>打开</button>
                <button type="button" data-module-action="edit">修改</button>
                <button type="button" data-module-action="toggle">${module.enabled ? "停用" : "启用"}</button>
                <button type="button" data-module-action="delete" class="danger"
                    ${module.is_temporary ? "disabled title=\"系统临时模块不可删除\"" : ""}>删除</button>
            </div>
        </article>`).join("") : `<div class="module-center-empty">尚无注册模块</div>`;
    hydrateIcons(list);
}

function renderedModuleOrder() {
    return Array.from(list.querySelectorAll(".module-center-row[data-module-id]"))
        .map(row => row.dataset.moduleId)
        .filter(Boolean);
}

function clearDragState() {
    draggingModuleId = "";
    dragStartOrder = [];
    for (const row of list.querySelectorAll(".module-center-row")) {
        row.classList.remove("is-dragging", "is-drag-target");
    }
}

async function persistModuleOrder() {
    if (reorderInProgress || !draggingModuleId) return;
    const nextOrder = renderedModuleOrder();
    const changed = nextOrder.some((id, index) => id !== dragStartOrder[index]);
    if (!changed) {
        clearDragState();
        return;
    }

    reorderInProgress = true;
    try {
        for (const [index, moduleId] of nextOrder.entries()) {
            const module = modules.find(item => item.id === moduleId);
            const file = module && app.vault.getAbstractFileByPath(module.path);
            if (!file) continue;
            await app.fileManager.processFrontMatter(file, frontmatter => {
                frontmatter.order = (index + 1) * 10;
            });
        }
        new Notice("模块顺序已保存");
    } catch (error) {
        console.error("Failed to persist module order", error);
        new Notice("模块顺序保存失败，请重试");
    } finally {
        reorderInProgress = false;
        clearDragState();
        render();
    }
}

function clearForm() {
    editingId = "";
    dv.container.querySelector("#module-editor-heading").textContent = "新增模块";
    const idInput = dv.container.querySelector("#module-form-id");
    idInput.disabled = false;
    idInput.value = "";
    dv.container.querySelector("#module-form-name").value = "";
    setSelectedIcon("blocks", "◫");
    iconPicker.hidden = true;
    dv.container.querySelector("#module-icon-search").value = "";
    dv.container.querySelector("#module-form-enabled").checked = true;
}

function openEditor(module = null) {
    editor.hidden = false;
    if (!module) {
        clearForm();
        return;
    }
    editingId = module.id;
    dv.container.querySelector("#module-editor-heading").textContent = `修改模块 · ${module.id}`;
    const idInput = dv.container.querySelector("#module-form-id");
    idInput.value = module.id;
    idInput.disabled = true;
    dv.container.querySelector("#module-form-name").value = module.name;
    setSelectedIcon(module.icon_id, module.icon);
    iconPicker.hidden = true;
    dv.container.querySelector("#module-icon-search").value = "";
    dv.container.querySelector("#module-form-enabled").checked = module.enabled;
}

function closeEditor() {
    editor.hidden = true;
    editingId = "";
}

async function saveModule() {
    const id = dv.container.querySelector("#module-form-id").value.trim().toLowerCase();
    const name = dv.container.querySelector("#module-form-name").value.trim();
    const iconId = dv.container.querySelector("#module-form-icon-id").value.trim();
    const icon = dv.container.querySelector("#module-form-icon").value.trim() || "◫";
    const enabled = dv.container.querySelector("#module-form-enabled").checked;

    if (!/^[a-z][a-z0-9-]*$/.test(id)) {
        new Notice("模块 ID 只能使用小写字母、数字和连字符，并以字母开头");
        return;
    }
    if (!name) {
        new Notice("请填写模块显示名称");
        return;
    }
    if (!editingId && modules.some(module => module.id === id)) {
        new Notice(`模块 ID “${id}” 已存在`);
        return;
    }
    if (modules.some(module => module.name === name && module.id !== editingId)) {
        new Notice(`模块名称“${name}”已存在`);
        return;
    }

    const existing = modules.find(module => module.id === editingId);
    const isNew = !existing;
    const order = existing?.order
        ?? modules.reduce((max, module) => Math.max(max, module.order), 0) + 10;
    const baseFolder = moduleFolder(id);
    await ensureFolderPath(baseFolder);
    await ensureFolderPath(resourceFolder(id));

    let page = existing?.page || modulePagePath(id, name);
    let managedPage = existing?.managed_page ?? true;

    if (existing?.managed_page && existing.name !== name) {
        const oldPage = app.vault.getAbstractFileByPath(`${existing.page}.md`);
        const nextPath = `${modulePagePath(id, name)}.md`;
        if (oldPage && !app.vault.getAbstractFileByPath(nextPath)) {
            await app.fileManager.renameFile(oldPage, nextPath);
            page = modulePagePath(id, name);
        }
    }

    const pagePath = page ? `${page}.md` : "";
    const shouldCreatePage = Boolean(
        pagePath && !app.vault.getAbstractFileByPath(pagePath)
    );
    if (shouldCreatePage) managedPage = true;

    const recordPath = existing?.path || `${DATA_FOLDER}/${id}.md`;
    let record = app.vault.getAbstractFileByPath(recordPath);
    if (!record) record = await app.vault.create(recordPath, "---\n---\n");

    await app.fileManager.processFrontMatter(record, frontmatter => {
        Object.assign(frontmatter, {
            id,
            name,
            icon,
            icon_id: iconId,
            order,
            enabled,
            page,
            is_temporary: existing?.is_temporary ?? false,
            managed_page: managedPage
        });
    });

    if (shouldCreatePage) {
        await app.vault.create(pagePath, modulePageTemplate({ id, name, icon }));
    }
    const resourceReadmePath = `${resourceFolder(id)}/README.md`;
    if (!app.vault.getAbstractFileByPath(resourceReadmePath)) {
        await app.vault.create(
            resourceReadmePath,
            `# ${name}资源\n\n这里保存“${name}”模块的笔记、附件与参考资料。\n`
        );
    }
    if (!isNew) {
        await rewriteDisplayName(id, existing.name, name);
    }

    closeEditor();
    render();
    new Notice(isNew ? "模块与基础页面已创建" : "模块已更新");
}

async function toggleModule(module) {
    const file = app.vault.getAbstractFileByPath(module.path);
    if (!file) return;
    let pageCreated = false;
    if (!module.enabled && !module.is_temporary && module.page) {
        const pagePath = `${module.page}.md`;
        if (!app.vault.getAbstractFileByPath(pagePath)) {
            await app.vault.create(
                pagePath,
                modulePageTemplate(module)
            );
            pageCreated = true;
        }
    }
    await app.fileManager.processFrontMatter(file, frontmatter => {
        frontmatter.enabled = !module.enabled;
        if (pageCreated) frontmatter.managed_page = true;
    });
    render();
    new Notice(module.enabled ? `已停用“${module.name}”` : `已启用“${module.name}”`);
}

async function deleteModule(module) {
    if (module.is_temporary) {
        new Notice("系统临时模块不可删除");
        return;
    }
    const refs = await collectReferences(module);
    const warning = [
        `确定删除模块“${module.name}”吗？`,
        "",
        `将同时删除 ${refs.tasks.length} 个任务，以及模块目录内的 ${refs.moduleFiles.length} 个文件。`,
        "模块注册文件和模块目录会移入 Obsidian 回收站；任务会从月度任务文件中移除。",
        "",
        "如果只是不想在工作台显示，请选择“停用”。确认仍要彻底删除吗？"
    ].join("\n");
    if (!window.confirm(warning)) return;

    if (refs.tasks.length) {
        await taskService.deleteMany(refs.tasks.map(task => task.task_id));
    }

    const record = app.vault.getAbstractFileByPath(module.path);
    if (record) await app.vault.trash(record, false);

    // 整个模块目录（含 Resources）一起进回收站；目录不存在时没东西可删
    const baseFolder = app.vault.getAbstractFileByPath(moduleFolder(module.id));
    if (baseFolder) await app.vault.trash(baseFolder, false);

    const pageIsInsideModuleFolder = String(module.page ?? "")
        .startsWith(`${moduleFolder(module.id)}/`);
    if (module.managed_page && module.page && !pageIsInsideModuleFolder) {
        const pageFile = app.vault.getAbstractFileByPath(`${module.page}.md`);
        if (pageFile) await app.vault.trash(pageFile, false);
    }
    render();
    new Notice(`已删除模块“${module.name}”及其关联内容`);
}

dv.container.__moduleCenterController?.abort();
const controller = new AbortController();
dv.container.__moduleCenterController = controller;

function protectEditorInput(editorElement, signal) {
    const fieldSelector = "input:not([type='hidden']), textarea, select";
    const textFieldSelector =
        "input[type='text'], input[type='search'], input[type='number'], textarea";

    for (const eventName of [
        "mousedown",
        "click",
        "dblclick",
        "keydown",
        "keyup",
        "keypress",
        "compositionstart",
        "compositionupdate",
        "compositionend"
    ]) {
        editorElement.addEventListener(eventName, event => {
            if (event.target.closest?.(fieldSelector)) {
                event.stopPropagation();
            }
        }, { signal });
    }

    editorElement.addEventListener("pointerdown", event => {
        const field = event.target.closest?.(fieldSelector);
        if (!field) return;
        event.stopPropagation();

        const textField = event.target.closest?.(textFieldSelector);
        if (!textField || textField.disabled || textField.readOnly) return;
        requestAnimationFrame(() => {
            if (textField.isConnected && document.activeElement !== textField) {
                textField.focus({ preventScroll: true });
            }
        });
    }, { signal });
}

protectEditorInput(editor, controller.signal);

dv.container.addEventListener("input", event => {
    if (event.target.matches("#module-icon-search")) {
        renderIconPicker(event.target.value);
    }
}, { signal: controller.signal });

dv.container.addEventListener("dragstart", event => {
    const handle = event.target.closest?.("[data-module-drag-handle]");
    const row = handle?.closest(".module-center-row[data-module-id]");
    if (!handle || !row || reorderInProgress) {
        event.preventDefault();
        return;
    }

    draggingModuleId = row.dataset.moduleId;
    dragStartOrder = renderedModuleOrder();
    row.classList.add("is-dragging");
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", draggingModuleId);
}, { signal: controller.signal });

dv.container.addEventListener("dragover", event => {
    if (!draggingModuleId || reorderInProgress) return;
    const targetRow = event.target.closest?.(".module-center-row[data-module-id]");
    const draggedRow = list.querySelector(
        `.module-center-row[data-module-id="${CSS.escape(draggingModuleId)}"]`
    );
    if (!targetRow || !draggedRow || targetRow === draggedRow) return;

    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    for (const row of list.querySelectorAll(".is-drag-target")) {
        row.classList.remove("is-drag-target");
    }
    targetRow.classList.add("is-drag-target");

    const bounds = targetRow.getBoundingClientRect();
    const insertAfter = event.clientY > bounds.top + bounds.height / 2;
    list.insertBefore(
        draggedRow,
        insertAfter ? targetRow.nextSibling : targetRow
    );
}, { signal: controller.signal });

dv.container.addEventListener("drop", event => {
    if (!draggingModuleId) return;
    event.preventDefault();
}, { signal: controller.signal });

dv.container.addEventListener("dragend", async () => {
    await persistModuleOrder();
}, { signal: controller.signal });

dv.container.addEventListener("click", async event => {
    if (event.target.closest("#module-icon-trigger")) {
        iconPicker.hidden = !iconPicker.hidden;
        if (!iconPicker.hidden) {
            renderIconPicker(
                dv.container.querySelector("#module-icon-search").value
            );
        }
        return;
    }

    const iconOption = event.target.closest("[data-icon-option]");
    if (iconOption) {
        setSelectedIcon(iconOption.dataset.iconOption, "◫");
        iconPicker.hidden = true;
        return;
    }

    if (event.target.closest("#module-center-create")) {
        openEditor();
        return;
    }
    if (event.target.closest("#module-editor-close, #module-form-cancel")) {
        closeEditor();
        return;
    }
    if (event.target.closest("#module-form-save")) {
        await saveModule();
        return;
    }

    const button = event.target.closest("[data-module-action]");
    const row = button?.closest("[data-module-id]");
    const module = modules.find(item => item.id === row?.dataset.moduleId);
    if (!button || !module) return;

    const action = button.dataset.moduleAction;
    if (action === "open" && module.page) {
        await app.workspace.openLinkText(module.page, "", false);
    } else if (action === "edit") {
        openEditor(module);
    } else if (action === "toggle") {
        await toggleModule(module);
    } else if (action === "delete") {
        await deleteModule(module);
    }
}, { signal: controller.signal });

render();
