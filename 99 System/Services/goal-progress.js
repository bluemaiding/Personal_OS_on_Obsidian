(function createGoalProgressKit() {
    /*
     * 目标进度的唯一算法，Goal Center / 工作台 / 模块页共用，避免三处各算一套。
     * 规则：
     *   1. 目标进度 = 它自己挂的任务 + 所有后代挂的任务，按"条数"算完成比例；
     *      不再是"子目标百分比的算术平均"（那样一条任务的 100% 和三十条的 100% 看不出区别）。
     *   2. 一条任务都没挂时，用 frontmatter 里手填的 progress（0-100）。
     *   3. 手填也没有 → percent = null，界面显示状态文字而不是假的 0%。
     * 注意：这个文件用 new Function("return " + 源码) 加载，最外层不能有注释。
     */

    // 自己 + 所有后代（循环引用靠"已收录"集合挡住）
    function descendants(rootId, goals) {
        const ids = new Set([rootId]);
        let grew = true;
        while (grew) {
            grew = false;
            for (const goal of goals) {
                if (goal.id && goal.parent_id && ids.has(goal.parent_id) && !ids.has(goal.id)) {
                    ids.add(goal.id);
                    grew = true;
                }
            }
        }
        return ids;
    }

    function statsFor(goal, goals, tasks, taskGoalId) {
        if (!goal) return { total: 0, done: 0, percent: null, source: "none", ids: new Set() };
        const ids = descendants(goal.id, goals);
        let total = 0;
        let done = 0;
        for (const task of tasks) {
            const linked = typeof taskGoalId === "function" ? taskGoalId(task) : task.goal_id;
            if (!linked || !ids.has(linked)) continue;
            total += 1;
            if (task.completed) done += 1;
        }
        if (total) {
            return { total, done, percent: Math.round(done / total * 100), source: "tasks", ids };
        }
        // 各视图的目标对象字段名不完全一致：解析过的用 manual_progress，
        // 直接拿 Dataview frontmatter 的用 progress
        const raw = goal.manual_progress ?? goal.progress;
        if (raw !== "" && raw !== null && raw !== undefined && Number.isFinite(Number(raw))) {
            const manual = Math.max(0, Math.min(100, Math.round(Number(raw))));
            return { total: 0, done: 0, percent: manual, source: "manual", ids };
        }
        return { total: 0, done: 0, percent: null, source: "none", ids };
    }

    // 兼容旧调用点：需要纯数字时用这个
    function percentFor(goal, goals, tasks, taskGoalId) {
        const stats = statsFor(goal, goals, tasks, taskGoalId);
        return stats.percent ?? 0;
    }

    function label(stats, statusLabel) {
        if (stats.source === "tasks") return `${stats.done}/${stats.total} 条任务`;
        if (stats.source === "manual") return "手填进度";
        return statusLabel ?? "未开始";
    }

    return { statsFor, percentFor, descendants, label };
})
