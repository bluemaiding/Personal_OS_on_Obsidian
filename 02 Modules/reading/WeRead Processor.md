---
cssclasses:
  - weread-processor-page
---

# 微信读书数据整理（可选）

此功能不是 Personal OS 的核心依赖。只有在你自行安装并配置微信读书插件、将同步笔记保存到 `02 Modules/reading/WeRead Raw` 后，才需要运行下面的处理器。未安装时，Dashboard、Goal、Task 与模块功能仍可正常使用。

```dataviewjs
await dv.view("99 System/Views/WeRead Processor");
```
