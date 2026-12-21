import { App, TFile, requestUrl } from 'obsidian';
import { getBookTitle, getCompletedReadCount, getRating, toDisplayText } from './BookUtils';

export interface YearBook {
    file: TFile;
    title: string;
    author: string;
    pages: number;
    rating: number;
    /** Where the cover comes from: a web address or an image in the vault. */
    cover: string;
    /** First time the book was finished in the year, as YYYY-MM-DD. */
    finished: string;
    reread: boolean;
}

export interface YearSummary {
    year: string;
    /** In the order they were finished. A book read twice in the year is listed once. */
    books: YearBook[];
    /** Pages of every read finished in the year, so a book read twice counts twice. */
    pages: number;
    averageRating: number;
    ratedCount: number;
    goal: number | null;
}

/** A date property as YYYY-MM-DD text, or empty if it isn't one. */
function toDate(value: unknown): string {
    const text = typeof value === 'string' ? value : value instanceof Date ? value.toISOString() : '';
    return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '';
}

/** Dates a book was finished, from its read history or, for older notes, dateRead or dateAdded. */
function getFinishDates(frontmatter: Record<string, unknown>): string[] {
    const dates: string[] = [];
    const history = frontmatter['readHistory'];
    if (Array.isArray(history)) {
        for (const session of history as { end?: unknown }[]) {
            const end = toDate(session?.end);
            if (end) dates.push(end);
        }
    }
    if (dates.length === 0 && getCompletedReadCount(frontmatter) > 0) {
        const fallback = toDate(frontmatter['dateRead']) || toDate(frontmatter['dateAdded']);
        if (fallback) dates.push(fallback);
    }
    return dates.sort();
}

function isBook(frontmatter: Record<string, unknown> | undefined): frontmatter is Record<string, unknown> {
    return frontmatter?.['type'] === 'book';
}

/** Years in which at least one book was finished, newest first. */
export function getYearsWithBooks(app: App): string[] {
    const years = new Set<string>();
    for (const file of app.vault.getMarkdownFiles()) {
        const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
        if (!isBook(frontmatter)) continue;
        for (const date of getFinishDates(frontmatter)) years.add(date.slice(0, 4));
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
}

export function summarizeYear(app: App, year: string, goal: number | null): YearSummary {
    const books: YearBook[] = [];
    let pages = 0;

    for (const file of app.vault.getMarkdownFiles()) {
        const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
        if (!isBook(frontmatter)) continue;

        const dates = getFinishDates(frontmatter);
        const inYear = dates.filter(date => date.startsWith(year));
        const first = inYear[0];
        if (!first) continue;

        const bookPages = parseInt(toDisplayText(frontmatter['pages'])) || 0;
        pages += bookPages * inYear.length;

        const hasHistory = Array.isArray(frontmatter['readHistory']) && frontmatter['readHistory'].length > 0;
        const reread = dates.some(date => date < first) || inYear.length > 1
            || (!hasHistory && getCompletedReadCount(frontmatter) > 1);
        const cover = frontmatter['image'] || frontmatter['cover'];

        books.push({
            file,
            title: getBookTitle(frontmatter, file.basename),
            author: toDisplayText(frontmatter['author']),
            pages: bookPages,
            rating: getRating(frontmatter),
            cover: typeof cover === 'string' ? cover.trim() : '',
            finished: first,
            reread
        });
    }

    books.sort((a, b) => a.finished.localeCompare(b.finished) || a.title.localeCompare(b.title));
    const rated = books.filter(book => book.rating > 0);
    const averageRating = rated.length ? rated.reduce((sum, book) => sum + book.rating, 0) / rated.length : 0;

    return { year, books, pages, averageRating, ratedCount: rated.length, goal };
}

export interface Highlight {
    label: string;
    value: string;
    detail: string;
}

export function getHighlights(summary: YearSummary): Highlight[] {
    const highlights: Highlight[] = [];
    const { books } = summary;

    const withPages = books.filter(book => book.pages > 0);
    const longest = withPages.reduce<YearBook | null>((best, book) => (!best || book.pages > best.pages ? book : best), null);
    if (longest) highlights.push({ label: 'Longest book', value: longest.title, detail: `${longest.pages.toLocaleString()} pages` });

    const authors = new Map<string, number>();
    for (const book of books) if (book.author) authors.set(book.author, (authors.get(book.author) ?? 0) + 1);
    const [topAuthor, topCount] = Array.from(authors).sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    if (topAuthor && topCount > 1) highlights.push({ label: 'Most-read author', value: topAuthor, detail: `${topCount} books` });

    const favorites = books.filter(book => Math.round(book.rating) >= 5).length;
    if (favorites > 0) highlights.push({ label: 'Five-star books', value: favorites.toString(), detail: favorites === 1 ? 'book' : 'books' });

    const rereads = books.filter(book => book.reread);
    if (rereads.length === 1 && rereads[0]) highlights.push({ label: 'Reread', value: rereads[0].title, detail: 'read again' });
    else if (rereads.length > 1) highlights.push({ label: 'Rereads', value: rereads.length.toString(), detail: 'books read again' });

    if (highlights.length < 4 && withPages.length > 1) {
        const shortest = withPages.reduce((best, book) => (book.pages < best.pages ? book : best));
        if (shortest !== longest) highlights.push({ label: 'Shortest book', value: shortest.title, detail: `${shortest.pages.toLocaleString()} pages` });
    }
    return highlights.slice(0, 4);
}

/** Loads covers once per address and keeps them for redraws. Images are fetched as files, so the card can be saved. */
export class CoverLoader {
    private cache = new Map<string, Promise<HTMLImageElement | null>>();
    private urls: string[] = [];

    constructor(private app: App) {}

    load(cover: string, book: TFile, small: boolean): Promise<HTMLImageElement | null> {
        let source = cover;
        if (/^https?:\/\//i.test(source) && small) {
            // The medium size is plenty for a small tile and much quicker to load
            source = source.replace(/^(https?:\/\/covers\.openlibrary\.org\/.+)-L\.jpg$/i, '$1-M.jpg');
        }
        const key = `${book.path}\n${source}`;
        let promise = this.cache.get(key);
        if (!promise) {
            promise = this.fetch(source, book).catch(() => null);
            this.cache.set(key, promise);
        }
        return promise;
    }

    private async fetch(source: string, book: TFile): Promise<HTMLImageElement | null> {
        if (!source) return null;
        let data: ArrayBuffer;
        if (/^https?:\/\//i.test(source)) {
            const response = await requestUrl({ url: source, throw: false });
            if (response.status !== 200) return null;
            data = response.arrayBuffer;
        } else {
            const path = source.replace(/^!?\[\[|\]\]$/g, '').split('|')[0] ?? '';
            const file = this.app.metadataCache.getFirstLinkpathDest(path, book.path);
            if (!file) return null;
            data = await this.app.vault.readBinary(file);
        }

        const url = URL.createObjectURL(new Blob([data]));
        this.urls.push(url);
        const image = new Image();
        image.src = url;
        await image.decode();
        // Open Library sends a 1x1 image when it has no cover
        return image.naturalWidth > 10 ? image : null;
    }

    destroy() {
        for (const url of this.urls) URL.revokeObjectURL(url);
        this.urls = [];
        this.cache.clear();
    }
}

export interface CardColors {
    background: string;
    surface: string;
    text: string;
    muted: string;
    accent: string;
    track: string;
}

/** Takes the card's colors from the current theme, so it matches light or dark mode and the accent color. */
export function getThemeColors(el: HTMLElement): CardColors {
    const style = getComputedStyle(el);
    const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    const dark = el.ownerDocument.body.hasClass('theme-dark');
    return {
        background: get('--background-primary', dark ? '#1e1e1e' : '#ffffff'),
        surface: get('--background-secondary', dark ? '#262626' : '#f6f6f6'),
        text: get('--text-normal', dark ? '#dadada' : '#222222'),
        muted: get('--text-muted', dark ? '#9a9a9a' : '#5c5c5c'),
        accent: get('--interactive-accent', '#7f6df2'),
        track: get('--background-modifier-border', dark ? '#363636' : '#e0e0e0')
    };
}

export const CARD_WIDTH = 1080;
const PADDING = 72;
const MAX_HEIGHT = 1920;
const GAP = 14;

export interface CoverGrid {
    columns: number;
    cellWidth: number;
}

/** Picks the most columns needed for the covers to fit a phone-shaped card, but never fewer than 4. */
export function getCoverGrid(count: number, top: number): CoverGrid {
    const width = CARD_WIDTH - PADDING * 2;
    let columns = 4;
    const size = (cols: number) => (width - GAP * (cols - 1)) / cols;
    const height = (cols: number) => Math.ceil(count / cols) * (size(cols) * 1.5 + GAP);
    while (columns < 12 && top + height(columns) + PADDING > MAX_HEIGHT) columns++;
    return { columns, cellWidth: size(columns) };
}

/** Draws the year card. Covers are passed in, in the same order as the books. */
export class CardPainter {
    private ctx: CanvasRenderingContext2D;
    private y = PADDING;

    constructor(private canvas: HTMLCanvasElement, private colors: CardColors, private font: string) {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas is not available');
        this.ctx = ctx;
    }

    /** Height of everything above the covers, so the grid size can be chosen before covers load. */
    static measureTop(summary: YearSummary, showChallenge: boolean): number {
        let y = PADDING + 36 + 150 + 40 + 190;
        if (showChallenge && summary.goal) y += 130;
        const highlights = getHighlights(summary).length;
        if (highlights) y += Math.ceil(highlights / 2) * 150 + 20;
        y += 70;
        return y;
    }

    draw(summary: YearSummary, showChallenge: boolean, grid: CoverGrid, covers: (HTMLImageElement | null)[]) {
        const { ctx, colors, canvas } = this;
        const top = CardPainter.measureTop(summary, showChallenge);
        const rows = Math.max(1, Math.ceil(summary.books.length / grid.columns));
        const gridHeight = summary.books.length ? rows * (grid.cellWidth * 1.5 + GAP) - GAP : 60;
        canvas.width = CARD_WIDTH;
        canvas.height = Math.round(top + gridHeight + PADDING);

        ctx.fillStyle = colors.background;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.textBaseline = 'alphabetic';
        this.y = PADDING;

        // Title
        this.text('MY YEAR IN BOOKS', PADDING, this.y + 30, 30, colors.accent, 700);
        this.y += 36;
        this.text(summary.year, PADDING - 6, this.y + 130, 150, colors.text, 800);
        this.y += 150 + 40;

        // Big numbers
        const stats: [string, string][] = [
            [summary.books.length.toLocaleString(), summary.books.length === 1 ? 'book' : 'books'],
            [summary.pages.toLocaleString(), 'pages']
        ];
        if (summary.ratedCount > 0) stats.push([`★ ${summary.averageRating.toFixed(1)}`, 'average rating']);
        const columnWidth = (CARD_WIDTH - PADDING * 2) / 3;
        stats.forEach(([value, label], i) => {
            const x = PADDING + i * columnWidth;
            this.text(value, x, this.y + 80, 88, colors.text, 800, columnWidth - 20);
            this.text(label, x, this.y + 128, 30, colors.muted, 500);
        });
        this.y += 190;

        if (showChallenge && summary.goal) this.drawChallenge(summary.books.length, summary.goal);

        const highlights = getHighlights(summary);
        if (highlights.length) {
            const width = (CARD_WIDTH - PADDING * 2 - 24) / 2;
            highlights.forEach((item, i) => {
                const x = PADDING + (i % 2) * (width + 24);
                const y = this.y + Math.floor(i / 2) * 150;
                this.roundRect(x, y, width, 130, 18, colors.surface);
                this.text(item.label, x + 28, y + 42, 26, colors.muted, 600, width - 56);
                this.text(item.value, x + 28, y + 86, 36, colors.text, 700, width - 56);
                this.text(item.detail, x + 28, y + 118, 24, colors.muted, 500, width - 56);
            });
            this.y += Math.ceil(highlights.length / 2) * 150 + 20;
        }

        this.text(`Finished in ${summary.year}`, PADDING, this.y + 36, 30, colors.muted, 600);
        this.y += 70;

        if (summary.books.length === 0) {
            this.text('No books finished yet.', PADDING, this.y + 40, 32, colors.muted, 500);
            return;
        }

        summary.books.forEach((book, i) => {
            const col = i % grid.columns;
            const row = Math.floor(i / grid.columns);
            const x = PADDING + col * (grid.cellWidth + GAP);
            const y = this.y + row * (grid.cellWidth * 1.5 + GAP);
            this.drawCover(book, covers[i] ?? null, x, y, grid.cellWidth, grid.cellWidth * 1.5);
        });
    }

    private drawChallenge(count: number, goal: number) {
        const { colors } = this;
        const width = CARD_WIDTH - PADDING * 2;
        const percent = Math.round((count / goal) * 100);
        this.text('Reading challenge', PADDING, this.y + 34, 30, colors.muted, 600);
        const status = count >= goal ? `Goal reached: ${count} of ${goal}` : `${count} of ${goal} · ${percent}%`;
        this.ctx.textAlign = 'right';
        this.text(status, PADDING + width, this.y + 34, 30, colors.text, 700);
        this.ctx.textAlign = 'left';
        this.roundRect(PADDING, this.y + 56, width, 22, 11, colors.track);
        const filled = Math.min(1, count / goal) * width;
        if (filled > 0) this.roundRect(PADDING, this.y + 56, Math.max(22, filled), 22, 11, colors.accent);
        this.y += 130;
    }

    private drawCover(book: YearBook, image: HTMLImageElement | null, x: number, y: number, w: number, h: number) {
        const { ctx, colors } = this;
        const radius = Math.max(4, w * 0.05);
        ctx.save();
        this.path(x, y, w, h, radius);
        ctx.clip();
        if (image) {
            // Fill the tile, cropping the cover rather than squashing it
            const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
            const sw = w / scale;
            const sh = h / scale;
            ctx.drawImage(image, (image.naturalWidth - sw) / 2, (image.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
        } else {
            ctx.fillStyle = colors.surface;
            ctx.fillRect(x, y, w, h);
            const size = Math.max(11, Math.round(w * 0.12));
            const lines = this.wrap(book.title, w - size, size, 700).slice(0, 5);
            ctx.textAlign = 'center';
            lines.forEach((line, i) => this.text(line, x + w / 2, y + h * 0.3 + i * size * 1.2, size, colors.text, 700));
            ctx.textAlign = 'left';
        }
        ctx.restore();
    }

    private setFont(size: number, weight: number) {
        this.ctx.font = `${weight} ${size}px ${this.font}`;
    }

    /** Draws one line of text, shortening it with an ellipsis if it is wider than maxWidth. */
    private text(text: string, x: number, y: number, size: number, color: string, weight: number, maxWidth?: number) {
        const { ctx } = this;
        this.setFont(size, weight);
        ctx.fillStyle = color;
        let line = text;
        if (maxWidth && ctx.measureText(line).width > maxWidth) {
            while (line.length > 1 && ctx.measureText(`${line}…`).width > maxWidth) line = line.slice(0, -1);
            line = `${line.trimEnd()}…`;
        }
        ctx.fillText(line, x, y);
    }

    private wrap(text: string, maxWidth: number, size: number, weight: number): string[] {
        this.setFont(size, weight);
        const lines: string[] = [];
        let line = '';
        for (const word of text.split(/\s+/)) {
            const next = line ? `${line} ${word}` : word;
            if (line && this.ctx.measureText(next).width > maxWidth) {
                lines.push(line);
                line = word;
            } else {
                line = next;
            }
        }
        if (line) lines.push(line);
        return lines;
    }

    private path(x: number, y: number, w: number, h: number, r: number) {
        const { ctx } = this;
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    private roundRect(x: number, y: number, w: number, h: number, r: number, color: string) {
        this.path(x, y, w, h, r);
        this.ctx.fillStyle = color;
        this.ctx.fill();
    }
}
