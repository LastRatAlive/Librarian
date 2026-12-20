import { App, Modal, TFile } from 'obsidian';
import LibrarianPlugin from './main';
import { describeSearchError } from './BookSearchModal';
import { toDisplayText } from './BookUtils';
import { addCoverToText, CoverMatch, findCovers, getBooksWithoutCover } from './CoverFinder';

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** Looks for missing covers on Open Library and lets the user check them before any note changes. */
export class CoverFinderModal extends Modal {
    private plugin: LibrarianPlugin;
    private closed = false;

    constructor(app: App, plugin: LibrarianPlugin) {
        super(app);
        this.plugin = plugin;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.createEl('h2', { text: 'Find missing covers' });
        const books = getBooksWithoutCover(this.app);
        if (books.length === 0) {
            contentEl.createEl('p', { text: 'All your books have a cover.' });
            return;
        }
        contentEl.createEl('p', { text: `You have ${plural(books.length, 'book')} without a cover. This looks them up on Open Library by ISBN, title and author. You can check the covers before your notes are changed.` });
        const buttons = contentEl.createDiv({ cls: 'librarian-modal-buttons' });
        const button = buttons.createEl('button', { text: 'Find covers', cls: 'mod-cta' });
        button.onclick = () => void this.search(books);
    }

    onClose() {
        this.closed = true;
        this.contentEl.empty();
    }

    /** Shows a progress bar and returns a function that moves it. */
    private showProgress(heading: string, total: number, buttonText: string, onStop: () => void): (done: number) => void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: heading });
        const status = contentEl.createEl('p', { text: `0 of ${total}`, attr: { 'aria-live': 'polite' } });
        const bar = contentEl.createEl('progress', { cls: 'librarian-progress-bar', attr: { max: total.toString(), value: '0' } });
        const buttons = contentEl.createDiv({ cls: 'librarian-modal-buttons' });
        const stopBtn = buttons.createEl('button', { text: buttonText });
        stopBtn.onclick = () => {
            stopBtn.disabled = true;
            onStop();
        };
        return done => {
            status.setText(`${done} of ${total}`);
            bar.setAttribute('value', done.toString());
        };
    }

    private async search(books: ReturnType<typeof getBooksWithoutCover>) {
        let stopped = false;
        let error = '';
        const found: CoverMatch[] = [];
        const onProgress = this.showProgress('Looking for covers', books.length, 'Stop and show results', () => { stopped = true; });
        try {
            await findCovers(this.app, books, found, onProgress, () => stopped || this.closed);
        } catch (e) {
            console.error('Could not finish looking for covers', e);
            error = describeSearchError(e);
        }
        if (this.closed) return;

        const foundFiles = new Set(found.map(match => match.file));
        this.showResults(found, books.filter(book => !foundFiles.has(book.file)).map(book => book.title), error, stopped);
    }

    private showResults(found: CoverMatch[], missing: string[], error: string, stopped: boolean) {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: 'Check the covers' });
        if (error) contentEl.createEl('p', { text: error, cls: 'librarian-import-error' });
        contentEl.createEl('p', { text: found.length > 0 ? `Found ${plural(found.length, 'cover')}. Untick any that are wrong.` : 'No covers were found.' });

        const selected = new Set(found);
        const buttons = contentEl.createDiv({ cls: 'librarian-modal-buttons' });
        const applyBtn = buttons.createEl('button', { cls: 'mod-cta' });
        const update = () => {
            applyBtn.setText(selected.size === 0 ? 'Nothing selected' : `Add ${plural(selected.size, 'cover')}`);
            applyBtn.disabled = selected.size === 0;
        };

        if (found.length > 0) {
            const grid = contentEl.createDiv({ cls: 'librarian-cover-grid' });
            // Put the less certain ones first
            const sorted = [...found].sort((a, b) => Number(b.source === 'title') - Number(a.source === 'title'));
            for (const match of sorted) {
                const item = grid.createEl('label', { cls: 'librarian-cover-option' });
                const frame = item.createDiv({ cls: 'librarian-cover-frame' });
                const box = frame.createEl('input', { type: 'checkbox' });
                box.checked = true;
                const toggle = (on: boolean) => {
                    box.checked = on;
                    if (on) selected.add(match);
                    else selected.delete(match);
                    item.toggleClass('is-unselected', !on);
                    update();
                };
                box.onchange = () => toggle(box.checked);

                const preview = match.url.replace(/(covers\.openlibrary\.org\/.*)-L\.jpg$/, '$1-M.jpg');
                const image = frame.createEl('img', { attr: { src: preview, alt: `Cover of ${match.title}`, loading: 'lazy' } });
                image.onerror = () => {
                    image.remove();
                    frame.createSpan({ text: 'Could not load this cover', cls: 'librarian-import-details' });
                    toggle(false);
                };
                item.createDiv({ text: match.title, cls: 'librarian-cover-title' });
                item.createDiv({ text: match.author, cls: 'librarian-import-details' });
                if (match.source === 'title') item.createDiv({ text: 'Matched by title', cls: 'librarian-import-details' });
            }
        }

        if (missing.length > 0) {
            const details = contentEl.createEl('details', { cls: 'librarian-import-group' });
            details.createEl('summary', { text: `${stopped || error ? 'Not found yet' : 'Not found'} (${missing.length})` });
            const list = details.createDiv({ cls: 'librarian-import-list' });
            missing.forEach(title => list.createDiv({ text: title, cls: 'librarian-import-row' }));
        }

        if (found.length > 0) {
            // Below the covers and the list of books that weren't found
            contentEl.append(buttons);
            applyBtn.onclick = () => void this.apply(found.filter(match => selected.has(match)));
            update();
        } else {
            buttons.remove();
        }
    }

    private async apply(matches: CoverMatch[]) {
        let stopped = false;
        let added = 0;
        const failed: string[] = [];
        const onProgress = this.showProgress('Adding covers', matches.length, 'Stop', () => { stopped = true; });
        const templateHasCover = await this.templateHasCover();

        for (const match of matches) {
            if (stopped || this.closed) break;
            try {
                let changed = false;
                await this.app.fileManager.processFrontMatter(match.file, (frontmatter: Record<string, unknown>) => {
                    // The note may have been given a cover in the meantime
                    if (toDisplayText(frontmatter['image']) || toDisplayText(frontmatter['cover'])) return;
                    frontmatter['image'] = match.url;
                    changed = true;
                });
                if (changed) {
                    await this.app.vault.process(match.file, content => addCoverToText(content, match.url, templateHasCover));
                    added++;
                }
            } catch (error) {
                console.error(`Could not add a cover to ${match.file.path}`, error);
                failed.push(match.title);
            }
            onProgress(added + failed.length);
        }

        if (this.closed) return;
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: stopped ? 'Stopped' : 'Covers added' });
        contentEl.createEl('p', { text: `Added ${plural(added, 'cover')}.` });
        if (failed.length > 0) contentEl.createEl('p', { text: `Could not change: ${failed.join(', ')}`, cls: 'librarian-import-error' });
        const buttons = contentEl.createDiv({ cls: 'librarian-modal-buttons' });
        const galleryBtn = buttons.createEl('button', { text: 'Open book gallery', cls: 'mod-cta' });
        galleryBtn.onclick = () => {
            this.close();
            void this.plugin.activateLibraryView();
        };
    }

    /** Whether new notes show their cover, so notes made without one can be filled in the same way. */
    private async templateHasCover(): Promise<boolean> {
        const { templatePath, bookTemplate } = this.plugin.settings;
        const file = templatePath ? this.app.vault.getAbstractFileByPath(templatePath) : null;
        const template = file instanceof TFile ? await this.app.vault.cachedRead(file) : bookTemplate;
        return /\{\{cover(_image)?\}\}/.test(template);
    }
}
