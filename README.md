# Personal OS on Obsidian

> 把 Obsidian 库变成一套真正在用的个人操作系统：任务、日程、模块、阅读，
> 全部落在纯 Markdown 里，克隆下来打开就能跑。

![周视图：今天居中的七天窗口，优先级色块、待安排托盘与侧栏日历](docs/screenshots/01-week.png)

没有构建步骤、没有后端服务、没有账号体系。任务月文件是唯一数据源，
DataviewJS 视图层把它渲染成日程、工作台和模块仪表盘；两个自研插件补齐侧栏日历与课表同步。
你写的每一行任务都是普通 Markdown checkbox，换个编辑器照样能读。

下面这些截图全部来自仓库同款界面（示例数据库，不含任何个人内容）。

## 界面长什么样

### 点一下任务块：详情贴在旁边，划线处直接改

![任务详情 peek 浮层](docs/screenshots/02-peek.png)

详情不跳页、不弹窗占满屏幕，而是像 Outlook 一样贴在你点的那个块旁边。
标题、日期、时间这些划了线的字段，点一下就地变成输入框：

![就地改时间，时长实时重算](docs/screenshots/03-inline-time.png)

改时间时右侧实时算出新时长；回车或点别处提交，Esc 只收起输入框不动数据，
改坏了有可撤销提示条兜底。时间行尾的小图标一键清除时间、回到全天。

### 右键：一块任务的完整菜单

![右键菜单：改到 / 时长 / 挪时间 / 分类 / 优先级 / 复制 / 删除](docs/screenshots/04-context-menu.png)

改到明天、加半小时、整体挪时间、换模块、调优先级、复制一份、删除……
不用打开笔记翻字段，菜单里直接做完，做完视图立刻刷新。

### 月视图看分布，议程看顺序

![月视图：任务 chip 按天落格](docs/screenshots/05-month.png)

月视图把整月铺成格子，chip 拖到别的日子就是改期，双击空白处新建。

![议程：未来 14 天按天列队](docs/screenshots/06-agenda.png)

议程按「几点到几点」顺排未来两周，勾一下框直接完成，适合早上过一遍今天。

### 工作台：今天一眼看完

![工作台：统计 Hero、今日焦点、本周与逾期](docs/screenshots/07-dashboard.png)

执行率、已完成、今日完成、记录天数摆在顶部；今日焦点按模块分栏，
逾期和到期单独列队提醒；快速添加任务不用离开本页。

### 模块中心：自己的体系自己排

![模块中心：注册表拖拽排序](docs/screenshots/08-module-center.png)

学习、能力进阶、人际工作、兴趣爱好……每个模块一行注册表，
拖手柄调顺序、改显示名、停用启用，各模块仪表盘的颜色与口径都从这里取。

### 深色也调好了

![深色暖棕回退档](docs/screenshots/09-dark-week.png)

浅色是暖纸＋苔绿，深色切到暖棕回退档，优先级色块在两边都保持可读。

## 里面有什么

- **日程三视图**：周 / 月 / 议程；周视图是以今天居中的七天横滚窗口，30 分钟一格；
  拖拽新建、移动、拖底边改时长；空白处按住拖也能框出新任务。
- **任务详情 peek**：贴块浮层＋划线处就地直改＋可撤销提示条（Ctrl+Z 也能撤）。
- **优先级色块**：P0 红实底 / P1 淡蓝 / P2 淡绿；已完成留原位淡出删除线；
  托盘只摆逾期未排期，目标不催。
- **工作台与模块仪表盘**：统计 Hero、今日焦点、本周总览、截止与逾期；
  每模块一张 dataviewjs 仪表盘，口径统一走注册表。
- **阅读整理**：WeRead Processor 把微信读书导出整理进 reading 模块（进度 / 摘录 / 书评）。
- **自研插件**：`personal-os-sidebar-calendar` 侧栏日历与时钟；
  `personal-os-course-sync` 课表导入与每日任务生成。
- **视觉**：暖纸＋苔绿浅色默认，深色暖棕回退；css 片段与 Primary 主题随库预置。

## 快速开始

1. 克隆本仓库，用 Obsidian「打开文件夹作为仓库」直接打开仓库根目录。
2. 社区插件市场安装 **Dataview** 并启用；确认 `dataview`、`personal-os-sidebar-calendar`、
   `personal-os-course-sync` 三个插件均已启用（启用列表已预置，自研插件代码随库附带，
   Dataview 的 DataviewJS 开关等设置已随 `data.json` 预置）。
3. 打开 `00 Home/工作台.md` 与 `00 Home/日程.md` 即可使用；css 片段与主题由 `appearance.json` 预置。
4. 任务、日记、阅读原始数据等个人内容首次使用时自动落入对应目录；
   仓库只带占位与示例，不含任何个人数据。

上手与改法详见 [开始使用.md](开始使用.md)、[如何修改.md](如何修改.md) 与 [使用指南/](使用指南/)。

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
├─ docs/screenshots/     本 README 的界面截图（示例数据）
├─ .obsidian/            配置、css 片段、Primary 主题、自研插件代码（dataview 仅带设置）
├─ 使用指南/             开始使用.md 如何修改.md
└─ LICENSE               MIT
```

## 开发说明

- 视图经 `dv.view()` 加载：**改 JS 下次渲染即生效；改 CSS 需重启 Obsidian**（dv.view 的样式按会话缓存）。
- 所有任务写操作走 `Services/task-service.js` 单入口（排队 + `vault.process` 原子改行），
  视图层乐观渲染＋可撤销提示条；撤销栈支持 Ctrl+Z。
- 语法自检：`{ echo "(async()=>{"; cat view.js; echo "})()"; } > /tmp/wrap.js && node --check /tmp/wrap.js`。
- 真机验收 harness（CDP 驱动 Obsidian、契约测试、逐节验收脚本与基线快照）保留在开发机库外目录，
  不随库发布；其中基线含个人任务数据，故不入库。
- 个人内容边界见 `.gitignore`：`01 Tasks` 月文件、阅读原始数据、日记月文件、插件导入状态、
  每设备 workspace 布局均排除；starter 示例与占位 README 保留以保证克隆即可开。

## 许可

MIT，见 [LICENSE](LICENSE)。