# Personal OS on Obsidian

一套跑在 Obsidian 里的个人操作系统：任务月文件是唯一数据源，DataviewJS 视图层负责日程、工作台、
模块仪表盘与阅读整理，自研插件补齐侧栏日历与课表同步。纯 Markdown + 原生 JS，无构建步骤、无外部服务。

## 功能

- **日程（Outlook 式）**：周 / 月 / 议程三视图；周视图以今天居中的七天横滚窗口，30 分钟一格；
  拖拽新建、移动、resize 改时长；右键菜单全能力（改到 / 时长 / 挪时间 / 分类 / 优先级 / 复制 / 删除 / 清除时间）。
- **任务详情 peek**：点块即贴浮层；标题 / 日期 / 时间划线处就地直改（回车或失焦提交、可撤销提示条、
  Esc 只收输入）；时间行尾一键清除回全天；未排期默认 09:00–10:00；非法时间段红字拦截。
- **优先级色块**：P0 红实底 / P1 淡蓝 / P2 淡绿；已完成留原位淡出删除线；托盘只摆逾期未排期（目标除外）。
- **工作台 Dashboard**：统计 Hero、模块入口、今日与逾期一览；模块中心拖拽排序持久化。
- **模块体系**：`99 System/Module Registry` 注册模块色与口径，`02 Modules` 每模块一张 dataviewjs 仪表盘。
- **阅读整理**：WeRead Processor 把微信读书导出整理进 reading 模块（进度 / 摘录 / 书评口径可配置）。
- **自研插件**：`personal-os-sidebar-calendar` 侧栏日历；`personal-os-course-sync` 课表导入与每日任务生成。
- **视觉**：暖纸＋苔绿浅色默认，深色暖棕回退档；css 片段与 Primary 主题随库配置预置。

## 目录结构

```text
├─ 00 Home/              工作台.md / 日程.md / 模块管理.md 三个入口
├─ 01 Tasks/             任务月文件（个人内容不入库；首次建任务时自动创建月文件）
├─ 02 Modules/           模块仪表盘笔记、starter 示例、资源占位 README
├─ 99 System/
│  ├─ Views/             Dashboard / Schedule / Module / Module Center / Shell / WeRead Processor
│  ├─ Services/          task-service（唯一写入口）/ task-ui / date-field / goal-progress
│  ├─ Templates/         Daily / Task
│  ├─ Module Registry/   模块注册表（色相 / 口径）
│  └─ Assets/            Lucide 图标包等静态资源
├─ .obsidian/            配置、css 片段、Primary 主题、自研插件代码（dataview 仅带设置）
├─ 使用指南/ 开始使用.md 如何修改.md
└─ LICENSE               MIT
```

## 快速开始

1. 克隆本仓库，用 Obsidian「打开文件夹作为仓库」直接打开仓库根目录。
2. 社区插件市场安装 **Dataview** 并启用；设置里确认 `dataview`、`personal-os-sidebar-calendar`、
   `personal-os-course-sync` 三个插件均已启用（启用列表已预置，自研插件代码随库附带）。
   Dataview 设置（含 DataviewJS 开关）已随 `data.json` 预置。
3. 打开 `00 Home/工作台.md` 与 `00 Home/日程.md` 即可使用；css 片段与主题由 `appearance.json` 预置。
4. 任务、日记、阅读原始数据等个人内容首次使用时自动落入对应目录；仓库只带占位与示例，不含任何个人数据。

上手与改法详见 [开始使用.md](开始使用.md)、[如何修改.md](如何修改.md) 与 [使用指南/](使用指南/)。

## 开发说明

- 视图经 `dv.view()` 加载：**改 JS 下次渲染即生效；改 CSS 需重启 Obsidian**（dv.view 的样式按会话缓存）。
- 所有任务写操作走 `Services/task-service.js` 单入口（排队 + `vault.process` 原子改行），
  视图层乐观渲染＋可撤销提示条；撤销栈支持 Ctrl+Z。
- 语法自检：`{ echo "(async()=>{"; cat view.js; echo "})()"; } > /tmp/wrap.js && node --check /tmp/wrap.js`。
- 真机验收 harness（CDP 驱动 Obsidian、契约测试、逐节验收脚本与基线快照）保留在开发机库外目录，
  不随库发布；其中基线含个人任务数据，故不入库。
- 个人内容边界见 `.gitignore`：`01 Tasks` 月文件、阅读原始数据、日记月文件、插件导入状态、
  每设备 workspace 布局均排除； starter 示例与占位 README 保留以保证克隆即可开。

## 许可

MIT，见 [LICENSE](LICENSE)。