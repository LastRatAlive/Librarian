import { ItemView, Notice, Platform, WorkspaceLeaf, setIcon } from 'obsidian';
import LibrarianPlugin from './main';
import { getReadingGoal } from './settings';
import { CardPainter, CoverLoader, getCoverGrid, getThemeColors, getYearsWithBooks, summarizeYear, YearSummary } from './YearInBooks';
import { ReadingGoalModal } from './ReadingGoalModal';

export const YEAR_VIEW_TYPE = 'librarian-year-view';

/** A shareable card for one year: totals, the reading challenge, highlights, and every cover. */
export class YearInBooksView extends ItemView {
    plugin: LibrarianPlugin;
    year: string;
    private covers: CoverLoader;
    private canvas: HTMLCanvasElement | null = null;
    private imageUrl = '';
    private drawing = 0;

    constructor(leaf: WorkspaceLeaf, plugin: LibrarianPlugin) {
        super(leaf);
        this.plugin = plugin;
        this.covers = new CoverLoader(this.app);
        this.year = YearInBooksView.defaultYear();
    }

    /** The current year, except in the first half of January, when last year's card is the one people want. */
    static defaultYear(): string {
        const now = new Date();
        const year = now.getMonth() === 0 && now.getDate() <= 15 ? now.getFullYear() - 1 : now.getFullYear();
        return year.toString();
    }

    getViewType(): string {
        return YEAR_VIEW_TYPE;
    }

    getDisplayText(): string {
        return 'Year in books';
    }

    getIcon(): string {
        return 'calendar-heart';
    }

    getState(): Record<string, unknown> {
        return { year: this.year };
    }

    async setState(state: unknown, result: { history: boolean }): Promise<void> {
        const year = (state as { year?: unknown } | null)?.year;
        if (typeof year === 'string' && /^\d{4}$/.test(year)) this.year = year;
        await super.setState(state, result);
        void this.render();
    }

    onOpen(): Promise<void> {
        // Redraw after edits settle, rather than on every keystroke in a book note
        let timer: number | null = null;
        this.registerEvent(this.app.metadataCache.on('resolved', () => {
            if (timer) window.clearTimeout(timer);
            timer = window.setTimeout(() => void this.render(), 1000);
        }));
        this.registerEvent(this.app.workspace.on('css-change', () => void this.render()));
        void this.render();
        return Promise.resolve();
    }

    onClose(): Promise<void> {
        this.covers.destroy();
        if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
        return Promise.resolve();
    }

    private getYears(): string[] {
        const years = new Set(getYearsWithBooks(this.app));
        years.add(new Date().getFullYear().toString());
        years.add(this.year);
        return Array.from(years).sort((a, b) => b.localeCompare(a));
    }

    async render() {
        const container = this.containerEl.children[1] as HTMLElement | undefined;
        if (!container) return;
        const run = ++this.drawing;

        const settings = this.plugin.settings;
        const summary = summarizeYear(this.app, this.year, getReadingGoal(settings, this.year));
        const showChallenge = settings.yearShowChallenge && summary.goal !== null;

        const scrollTop = container.scrollTop;
        container.empty();
        container.addClass('librarian-year-view');
        this.renderToolbar(container, summary);

        const frame = container.createDiv({ cls: 'librarian-year-frame' });
        const status = frame.createDiv({ text: 'Loading covers…', cls: 'librarian-year-status' });
        container.scrollTop = scrollTop;

        // Choose the grid first, so the covers are fetched at the size they are drawn
        const grid = getCoverGrid(summary.books.length, CardPainter.measureTop(summary, showChallenge));
        const small = grid.cellWidth <= 180;
        let done = 0;
        const images = await Promise.all(summary.books.map(async book => {
            const image = await this.covers.load(book.cover, book.file, small);
            if (run === this.drawing) status.setText(`Loading covers… ${++done} of ${summary.books.length}`);
            return image;
        }));
        if (run !== this.drawing) return;

        const canvas = container.ownerDocument.createElement('canvas');
        try {
            const font = getComputedStyle(container).fontFamily || 'sans-serif';
            new CardPainter(canvas, getThemeColors(container), font).draw(summary, showChallenge, grid, images);
        } catch (error) {
            console.error('Could not draw the year in books', error);
            status.setText('The card could not be drawn on this device.');
            return;
        }
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
        if (run !== this.drawing || !blob) return;

        this.canvas = canvas;
        if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
        this.imageUrl = URL.createObjectURL(blob);
        status.remove();
        frame.createEl('img', {
            cls: 'librarian-year-card',
            attr: { src: this.imageUrl, alt: `${summary.year} in books: ${summary.books.length} books, ${summary.pages.toLocaleString()} pages` }
        });
    }

    private renderToolbar(container: HTMLElement, summary: YearSummary) {
        const toolbar = container.createDiv({ cls: 'librarian-year-toolbar' });
        const years = this.getYears();
        const index = years.indexOf(this.year);

        const nav = toolbar.createDiv({ cls: 'librarian-year-nav' });
        const older = nav.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': 'Previous year' } });
        setIcon(older, 'chevron-left');
        older.disabled = index >= years.length - 1;
        older.onclick = () => this.showYear(years[index + 1]);

        const select = nav.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Year' } });
        for (const year of years) select.createEl('option', { text: year, value: year });
        select.value = this.year;
        select.onchange = () => this.showYear(select.value);

        const newer = nav.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': 'Next year' } });
        setIcon(newer, 'chevron-right');
        newer.disabled = index <= 0;
        newer.onclick = () => this.showYear(years[index - 1]);

        const actions = toolbar.createDiv({ cls: 'librarian-year-actions' });

        const settings = this.plugin.settings;
        const goalText = summary.goal ? `Goal: ${summary.goal}` : 'Set goal';
        const goalButton = actions.createEl('button', { text: goalText, attr: { 'aria-label': `Reading goal for ${this.year}` } });
        goalButton.onclick = () => new ReadingGoalModal(this.app, this.plugin, this.year, () => void this.render()).open();

        if (summary.goal) {
            const toggle = actions.createEl('label', { cls: 'librarian-year-toggle' });
            const checkbox = toggle.createEl('input', { type: 'checkbox' });
            checkbox.checked = settings.yearShowChallenge;
            toggle.appendText(' Show goal');
            checkbox.onchange = async () => {
                settings.yearShowChallenge = checkbox.checked;
                await this.plugin.saveSettings();
                void this.render();
            };
        }

        const save = actions.createEl('button', { text: 'Save image', cls: 'mod-cta' });
        save.onclick = () => void this.saveImage();

        if (Platform.isDesktop) {
            const copy = actions.createEl('button', { text: 'Copy image' });
            copy.onclick = () => void this.copyImage();
        }
    }

    private showYear(year: string | undefined) {
        if (!year || year === this.year) return;
        this.year = year;
        void this.render();
    }

    private getBlob(): Promise<Blob | null> {
        const canvas = this.canvas;
        if (!canvas) return Promise.resolve(null);
        return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    }

    private async saveImage() {
        const blob = await this.getBlob();
        if (!blob) {
            new Notice('The card is still loading.');
            return;
        }
        try {
            const name = `year-in-books-${this.year}`;
            let path = `${name}.png`;
            for (let i = 1; await this.app.vault.adapter.exists(path); i++) path = `${name}-${i}.png`;
            const file = await this.app.vault.createBinary(path, await blob.arrayBuffer());
            new Notice(`Saved ${file.path} to the top folder of your vault.`);
            void this.app.workspace.getLeaf('tab').openFile(file);
        } catch (error) {
            console.error('Could not save the year in books', error);
            new Notice('The image could not be saved.');
        }
    }

    private async copyImage() {
        const blob = await this.getBlob();
        if (!blob) {
            new Notice('The card is still loading.');
            return;
        }
        try {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            new Notice('Image copied.');
        } catch (error) {
            console.error('Could not copy the year in books', error);
            new Notice('The image could not be copied. Try saving it instead.');
        }
    }
}
