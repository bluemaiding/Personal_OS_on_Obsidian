const CONFIG_PATH = "02 Modules/reading/WeRead Config.md";
const STATE_PATH = "02 Modules/reading/Reading State.md";
const HIGHLIGHTS_FOLDER = "02 Modules/reading/Highlights";

function yamlString(value) {
    return JSON.stringify(String(value ?? ""));
}

function dateText(value) {
    if (value?.toFormat) return value.toFormat("yyyy-MM-dd");
    return String(value ?? "").slice(0, 10);
}

function numericProgress(value) {
    const number = Number(String(value ?? "").replace("%", "").trim());
    return Number.isFinite(number) ? number : 0;
}

function parseDate(value) {
    const text = dateText(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
    const date = new Date(`${text}T00:00:00`);
    return Number.isNaN(date.getTime()) ? null : date;
}

function loadConfig() {
    const file = app.vault.getAbstractFileByPath(CONFIG_PATH);
    const data = file
        ? app.metadataCache.getFileCache(file)?.frontmatter ?? {}
        : {};
    const config = {
        minProgress: Number(data.min_progress),
        recentDays: Number(data.recent_days),
        quoteMinLength: Number(data.quote_min_length),
        quoteMaxLength: Number(data.quote_max_length)
    };
    if (
        !Number.isFinite(config.minProgress)
        || !Number.isFinite(config.recentDays)
        || !Number.isFinite(config.quoteMinLength)
        || !Number.isFinite(config.quoteMaxLength)
    ) {
        throw new Error("WeRead Config 缺少有效筛选配置");
    }
    return config;
}

function activeBooks(config) {
    const cutoff = new Date();
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - config.recentDays);

    return app.vault.getMarkdownFiles()
        .map(file => {
            const data = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
            return { file, data };
        })
        .filter(({ data }) => String(data.doc_type ?? "") === "weread-highlights-reviews")
        .map(({ file, data }) => ({
            file,
            bookId: String(data.bookId ?? ""),
            title: String(data.title ?? file.basename),
            author: String(data.author ?? ""),
            cover: String(data.cover ?? ""),
            readingStatus: String(data.readingStatus ?? ""),
            progress: numericProgress(data.progress),
            readingTime: String(data.readingTime ?? ""),
            readingDate: dateText(data.readingDate),
            lastReadDate: dateText(data.lastReadDate),
            lastReadValue: parseDate(data.lastReadDate),
            noteCount: Number(data.noteCount) || 0
        }))
        .filter(book =>
            book.bookId
            && book.readingStatus === "2"
            && book.progress >= config.minProgress
            && book.lastReadValue
            && book.lastReadValue >= cutoff
        )
        .sort((a, b) => b.lastReadValue - a.lastReadValue);
}

function parseHighlights(content) {
    const lines = content.split(/\r?\n/);
    const highlights = [];
    let chapter = "未分章";

    for (let index = 0; index < lines.length; index += 1) {
        const heading = lines[index].match(/^##\s+(.+)$/);
        if (heading) {
            chapter = heading[1].trim();
            continue;
        }

        const quote = lines[index].match(
            /^>\s*📌\s*\[(.+)\]\(<?(weread:\/\/[^)>]+)>?\)\s*$/
        );
        if (!quote) continue;

        const time = lines[index + 1]?.match(
            /^>\s*⏱\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})/
        );
        highlights.push({
            chapter,
            quote: quote[1].trim(),
            url: quote[2],
            highlightedAt: time?.[1] ?? ""
        });
    }

    return highlights;
}

function stateMarkdown(book) {
    return `---\nbook_id: ${yamlString(book.bookId)}\ntitle: ${yamlString(book.title)}\nauthor: ${yamlString(book.author)}\ncover: ${yamlString(book.cover)}\nprogress: ${book.progress}\nreading_time: ${yamlString(book.readingTime)}\nnote_count: ${book.noteCount}\nlast_read_date: ${yamlString(book.lastReadDate)}\nsource: weread\nsource_path: ${yamlString(book.file.path)}\n---\n\n# 当前阅读\n\n该文件由 Personal OS Reading Processor 更新，请通过 [[02 Modules/reading/WeRead Processor|更新微信读书数据]] 刷新。\n`;
}

function highlightsMarkdown(book, highlights) {
    const groups = new Map();
    for (const highlight of highlights) {
        if (!groups.has(highlight.chapter)) groups.set(highlight.chapter, []);
        groups.get(highlight.chapter).push(highlight);
    }

    const body = Array.from(groups.entries()).map(([chapter, items]) => `
## ${chapter}

${items.map(item => `- ${item.quote}\n  - highlighted_at: ${item.highlightedAt || "未记录"}\n  - source: [微信读书](<${item.url}>)`).join("\n")}
`).join("\n");

    return `---\nbook_id: ${yamlString(book.bookId)}\ntitle: ${yamlString(book.title)}\nauthor: ${yamlString(book.author)}\nsource: weread\nsource_path: ${yamlString(book.file.path)}\n---\n\n# 《${book.title}》划线\n${body || "\n暂无划线。\n"}`;
}

async function upsert(path, content) {
    const file = app.vault.getAbstractFileByPath(path);
    if (file) {
        await app.vault.process(file, () => content);
    } else {
        await app.vault.create(path, content);
    }
}

async function updateReadingData() {
    const config = loadConfig();
    const books = activeBooks(config);
    if (!books.length) throw new Error("没有符合 WeRead Config 的活跃阅读书籍");

    await upsert(STATE_PATH, stateMarkdown(books[0]));

    let highlightCount = 0;
    for (const book of books) {
        const source = await app.vault.cachedRead(book.file);
        const highlights = parseHighlights(source);
        highlightCount += highlights.length;
        const safeBookId = book.bookId.replace(/[\\/:*?"<>|]/g, "-");
        await upsert(
            `${HIGHLIGHTS_FOLDER}/${safeBookId}.md`,
            highlightsMarkdown(book, highlights)
        );
    }

    return {
        current: books[0],
        bookCount: books.length,
        highlightCount
    };
}

dv.container.classList.add("weread-processor-host");
dv.container.innerHTML = `
    <section class="weread-processor-card">
        <span>PERSONAL OS · READING PROCESSOR</span>
        <h2>微信读书数据整理</h2>
        <p>原始同步笔记保持只读；这里只更新 Reading State 与 Highlights。</p>
        <button type="button" id="weread-update-button">↻ 更新微信读书数据</button>
        <div id="weread-update-status">点击按钮开始整理。</div>
    </section>`;

dv.container.__wereadProcessorController?.abort();
const controller = new AbortController();
dv.container.__wereadProcessorController = controller;

dv.container.addEventListener("click", async event => {
    const button = event.target.closest("#weread-update-button");
    if (!button) return;

    const status = dv.container.querySelector("#weread-update-status");
    button.disabled = true;
    status.textContent = "正在扫描微信读书原始笔记并更新整理层…";
    try {
        const result = await updateReadingData();
        status.textContent = `更新完成：当前阅读《${result.current.title}》，处理 ${result.bookCount} 本活跃书籍、${result.highlightCount} 条划线。`;
        new Notice("微信读书数据整理完成");
    } catch (error) {
        status.textContent = `更新失败：${error.message}`;
        new Notice(`微信读书更新失败：${error.message}`);
    } finally {
        button.disabled = false;
    }
}, { signal: controller.signal });
