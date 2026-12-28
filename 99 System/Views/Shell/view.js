const active = input.active || "总览";
const shellObsidianApi = window.personalOsLocalIconApi
  ?? window.personalOsIconApi
  ?? {};

function hydrateRegistryIcons(scope) {
  if (typeof shellObsidianApi.setIcon !== "function") return;
  for (const element of scope.querySelectorAll("[data-lucide-icon]")) {
    const iconId = element.dataset.lucideIcon;
    if (!iconId) continue;
    element.empty();
    try {
      shellObsidianApi.setIcon(element, iconId);
    } catch (error) {
      element.textContent = element.dataset.iconFallback || "◫";
    }
  }
}

function asBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return value === true || String(value).toLowerCase() === "true";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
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
    isTemporary: asBoolean(module.is_temporary, false)
  }))
  .filter(module => module.id && module.enabled && !module.isTemporary)
  .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, "zh-CN"));

const navItems = [
  { id: "overview", name: "总览", icon: "▦", page: "00 Home/工作台" },
  ...registeredModules
];
const navColumnCount = navItems.length + 2;
const hero = input.hero ?? {};
const heroPrimary = String(hero.primary ?? input.title ?? "Personal OS");
const heroSecondary = String(hero.secondary ?? "");
const heroDescription = String(hero.description ?? "");
const heroKeywords = Array.isArray(hero.keywords)
  ? hero.keywords.slice(0, 3).map(String)
  : [];

dv.container.innerHTML = `
<div class="pos-dashboard">

  <section class="pos-hero pos-module-hero">
    <div class="pos-hero-copy">
      <div class="pos-module-title">
        <span class="pos-module-title-primary">${escapeHtml(heroPrimary)}</span>
        ${heroSecondary ? `
          <span class="pos-module-title-separator" aria-hidden="true">·</span>
          <span class="pos-module-title-secondary">${escapeHtml(heroSecondary)}</span>
        ` : ""}
      </div>
      ${heroDescription
        ? `<p class="pos-module-description">${escapeHtml(heroDescription)}</p>`
        : ""
      }
      ${heroKeywords.length
        ? `<div class="pos-module-keywords">${heroKeywords.map(keyword =>
            `<span>${escapeHtml(keyword)}</span>`
          ).join("")}</div>`
        : ""
      }
    </div>

    <div class="pos-hero-right">
      ${input.contextLabel
        ? `<div class="pos-date">${escapeHtml(input.contextLabel)}</div>`
        : ""
      }

      <div class="pos-kpis">
        ${(input.kpis || []).map(kpi => `
          <div class="pos-kpi">
            <span>${escapeHtml(kpi.label)}</span>
            <strong>${escapeHtml(kpi.value)}</strong>
          </div>
        `).join("")}
      </div>
    </div>
  </section>

  <nav class="pos-nav" style="--pos-nav-count:${navColumnCount}">
    ${navItems.map(item => `
      <div
        class="${item.id === active || item.name === active ? "active" : ""}"
        data-module-id="${escapeHtml(item.id)}"
        data-page="${escapeHtml(item.page)}">
        <span class="pos-registry-icon"
              data-lucide-icon="${escapeHtml(item.iconId ?? "")}"
              data-icon-fallback="${escapeHtml(item.icon)}">${escapeHtml(item.icon)}</span> ${escapeHtml(item.name)}
      </div>
    `).join("")}
    <div data-system-page="00 Home/模块管理">⚙ 模块管理</div>
  </nav>

  <main class="pos-module-body">
    ${input.content || ""}
  </main>

</div>
`;

hydrateRegistryIcons(dv.container);

// 模块页 hero 背景由 dashboard.css 的渐变负责，以前这里会往 .pos-module-hero 上挂一张图片的 CSS 变量
// （那条变量没有任何样式在用，随那两张模板自带图片一起删掉了）

dv.container.__shellNavigationController?.abort();
const controller = new AbortController();
dv.container.__shellNavigationController = controller;

dv.container.querySelector(".pos-nav")?.addEventListener("click", async event => {
  const target = event.target.closest("[data-page], [data-system-page]");
  const page = target?.dataset.page || target?.dataset.systemPage;
  if (!page) return;
  await app.workspace.openLinkText(page, "", false);
}, { signal: controller.signal });
