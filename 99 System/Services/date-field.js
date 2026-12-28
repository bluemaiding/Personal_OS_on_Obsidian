(function createDateFieldKit(app) {
    /*
     * 好打的日期输入框
     *
     * 原生 <input type="date"> 在中文环境下第一段是"年"，空着的时候你一敲数字
     * 就全灌进年格里（打 1009 变成公元 1009 年），然后才跳到月 —— 这就是"打完数字就切月"。
     * 这里换成文本框：接受 10/15、10-15、1015、1120、2026-11-20、10月20日、明天、下周五，
     * 失焦时统一成 YYYY-MM-DD；旁边留一个日历按钮，用原生选择器点选。
     *
     * 注意：这个文件被 `new Function("return " + 源码)` 加载，所以最外层不能再有注释，
     * 否则 return 后面换行会被自动分号插入截断。
     */
    const WEEKDAYS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };

    function pad(value) { return String(value).padStart(2, "0"); }

    function dateKey(date) {
        return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
    }

    function todayKey() { return dateKey(new Date()); }

    function isDateKey(value) { return /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")); }

    function validKey(key) {
        if (!isDateKey(key)) return false;
        const [y, m, d] = key.split("-").map(Number);
        const date = new Date(y, m - 1, d);
        return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
    }

    function shiftDays(fromKey, days) {
        const date = new Date(`${fromKey}T00:00:00`);
        date.setDate(date.getDate() + days);
        return dateKey(date);
    }

    function weekdayKey(target, today, nextWeeks) {
        const current = new Date(`${today}T00:00:00`);
        const monday = new Date(current);
        monday.setDate(current.getDate() - ((current.getDay() + 6) % 7));
        const date = new Date(monday);
        date.setDate(monday.getDate() + (nextWeeks ? 7 * nextWeeks : 0) + ((target + 6) % 7));
        if (!nextWeeks && dateKey(date) < today) date.setDate(date.getDate() + 7);
        return dateKey(date);
    }

    function monthDayKey(month, day, today) {
        const year = Number(today.slice(0, 4));
        let date = new Date(year, month - 1, day);
        if (Number.isNaN(date.getTime())) return "";
        if (shiftDays(today, -7) > dateKey(date)) date = new Date(year + 1, month - 1, day);
        return validKey(dateKey(date)) ? dateKey(date) : "";
    }

    // 宽松解析：认不动就返回 ""
    function normalizeDateText(raw, today = todayKey()) {
        const text = String(raw ?? "").trim();
        if (!text) return "";
        if (validKey(text)) return text;

        const words = [
            [/^(今天|今日)$/, () => today],
            [/^(明天|明日)$/, () => shiftDays(today, 1)],
            [/^(后天)$/, () => shiftDays(today, 2)],
            [/^(大后天)$/, () => shiftDays(today, 3)]
        ];
        for (const [pattern, pick] of words) {
            if (pattern.test(text)) return pick();
        }

        let match = text.match(/^(?:下|这|本)?(?:个)?(?:周|星期|礼拜)([一二三四五六日天])$/);
        if (match) return weekdayKey(WEEKDAYS[match[1]], today, /^下/.test(text) ? 1 : 0);
        match = text.match(/^下(?:下)?(?:周|星期|礼拜)([一二三四五六日天])$/);
        if (match) return weekdayKey(WEEKDAYS[match[1]], today, /^下下/.test(text) ? 2 : 1);

        match = text.match(/^(\d{1,2})\s*[月\/\-.\s]\s*(\d{1,2})\s*[日号]?$/);
        if (match) return monthDayKey(Number(match[1]), Number(match[2]), today);

        match = text.match(/^(\d{1,2})\s*[日号]?$/);
        if (match) return monthDayKey(Number(today.slice(5, 7)), Number(match[1]), today);

        // 4 位连写：1015 = 10 月 15 日；112030 这种不认
        match = text.match(/^(\d{3,4})$/);
        if (match) {
            const digits = pad(Number(match[1])).padStart(4, "0");
            return monthDayKey(Number(digits.slice(0, 2)), Number(digits.slice(2)), today);
        }

        match = text.match(/^(\d{4})\s*[\/\-.\s年]\s*(\d{1,2})\s*[\/\-.\s月]\s*(\d{1,2})\s*[日号]?$/);
        if (match) {
            const key = `${match[1]}-${pad(match[2])}-${pad(match[3])}`;
            return validKey(key) ? key : "";
        }
        return "";
    }

    function escapeHtml(value) {
        return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
            .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    // 默认值：文本框带 id/name，日历按钮和隐藏的原生框跟着走
    function fieldMarkup({ id = "", name = "", value = "", className = "", label = "选择日期" } = {}) {
        const safe = validKey(value) ? value : "";
        return `
            <span class="pos-date-field ${escapeHtml(className)}">
                <input
                    class="pos-date-text"
                    type="text"
                    inputmode="numeric"
                    autocomplete="off"
                    placeholder="2026-10-09"
                    title="可以打 10/15、1015、明天、下周五"
                    ${id ? `id="${escapeHtml(id)}"` : ""}
                    ${name ? `name="${escapeHtml(name)}"` : ""}
                    value="${escapeHtml(safe)}"
                >
                <button type="button" class="pos-date-pick" tabindex="-1" aria-label="${escapeHtml(label)}">▦</button>
                <input class="pos-date-native" type="date" tabindex="-1" aria-hidden="true" value="${escapeHtml(safe)}">
            </span>`;
    }

    // 一次绑定、整块容器复用（失焦/回车归一化，按钮开原生日历）
    function attach(root, options = {}) {
        if (!root || root.__posDateKit) return;
        root.__posDateKit = true;

        const settle = input => {
            const raw = input.value.trim();
            if (!raw) { input.dataset.lastValid && (input.value = input.dataset.lastValid); return; }
            const key = normalizeDateText(raw);
            if (key) {
                input.value = key;
                input.dataset.lastValid = key;
                const native = input.parentElement?.querySelector(".pos-date-native");
                if (native) native.value = key;
                options.onSettled?.(input, key);
            } else {
                const previous = input.dataset.lastValid ?? "";
                input.value = previous;
                options.onInvalid?.(input, raw);
            }
        };

        root.addEventListener("focusin", event => {
            if (event.target.matches?.(".pos-date-text")) {
                event.target.dataset.lastValid = event.target.value;
                event.target.select?.();
            }
        });
        root.addEventListener("blur", event => {
            if (event.target.matches?.(".pos-date-text")) settle(event.target);
        }, true);
        root.addEventListener("keydown", event => {
            if (!event.target.matches?.(".pos-date-text")) return;
            if (event.key === "Enter") { event.preventDefault(); event.target.blur(); }
        });
        root.addEventListener("click", event => {
            const button = event.target.closest?.(".pos-date-pick");
            if (!button) return;
            const wrapper = button.parentElement;
            const text = wrapper.querySelector(".pos-date-text");
            const native = wrapper.querySelector(".pos-date-native");
            if (!native) return;
            native.value = normalizeDateText(text.value) || todayKey();
            try { native.showPicker?.(); } catch (error) { native.focus(); native.click?.(); }
        });
        root.addEventListener("change", event => {
            if (!event.target.matches?.(".pos-date-native")) return;
            const wrapper = event.target.closest(".pos-date-field");
            const text = wrapper?.querySelector(".pos-date-text");
            if (text && validKey(event.target.value)) {
                text.value = event.target.value;
                text.dataset.lastValid = event.target.value;
                options.onSettled?.(text, event.target.value);
            }
        });
    }

    return { normalizeDateText, fieldMarkup, attach, validKey, todayKey, shiftDays, dateKey };
})
