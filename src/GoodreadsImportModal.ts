import { App, Modal, Setting } from 'obsidian';
import LibrarianPlugin from './main';
import { BookData, writeBookNote } from './BookCreator';
import { ExistingBooks } from './BookMatch';
import { parseGoodreadsExport } from './Goodreads';

interface ImportRow {
    book: BookData;
    /** Where the book already is, or '' if it is new. */
    duplicateOf: string;
    selected: boolean;
}

const plural = (count: number) => count === 1 ? '1 book' : `${count} books`;

/** Reads a Goodreads export, shows what it found, and creates notes for the books the user picks. */
export class GoodreadsImportModal extends Modal {
    private plugin: LibrarianPlugin;
    private rows: ImportRow[] = [];
    private cancelled = false;

    constructor(app: App, plugin: LibrarianPlugin) {
        super(app);
        this.plugin = plugin;
    }

    onOpen() {
        this.showFilePicker();
    }

    onClose() {
        // Closing part way through stops after the note being written
        this.cancelled = true;
        this.contentEl.empty();
    }

    private showFilePicker(error = '') {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: 'Import from Goodreads' });
        contentEl.createEl('p', { text: 'On the Goodreads website, open My Books and export your library from the import and export page. Then choose the file here. You can check the books before anything is added.' });
        if (error) contentEl.createEl('p', { text: error, cls: 'librarian-import-error' });

        const input = contentEl.createEl('input', { type: 'file', cls: 'is-hidden', attr: { accept: '.csv,text/csv,text/comma-separated-values' } });
        input.onchange = () => {
            const file = input.files?.[0];
            if (file) void this.readFile(file);
        };
        new Setting(contentEl).addButton(btn => btn
            .setButtonText('Choose file')
            .setCta()
            .onClick(() => input.click()));
    }

    private async readFile(file: File) {
        try {
            const books = parseGoodreadsExport(await file.text());
            if (books.length === 0) throw new Error('There are no books in this file.');

            const existing = new ExistingBooks(this.app);
            this.rows = books.map(book => {
                const identity = { ...book, series: book.imported?.series };
                const duplicateOf = existing.find(identity)?.name ?? '';
                if (!duplicateOf) existing.add(identity, book.title);
                return { book, duplicateOf, selected: !duplicateOf };
            });
        } catch (error) {
            this.showFilePicker(error instanceof Error ? error.message : 'The file could not be read.');
            return;
        }
        this.showPreview();
    }

    private showPreview() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: 'Check your books' });

        const fresh = this.rows.filter(row => !row.duplicateOf);
        const duplicates = this.rows.filter(row => row.duplicateOf);
        contentEl.createEl('p', { text: `Found ${plural(this.rows.length)}. Tick the ones you want to add.` });

        let importBtn: HTMLButtonElement | null = null;
        const update = () => {
            const count = this.rows.filter(row => row.selected).length;
            if (!importBtn) return;
            importBtn.setText(count === 0 ? 'Nothing selected' : `Add ${plural(count)}`);
            importBtn.disabled = count === 0;
        };

        if (fresh.length > 0) this.renderGroup('New', fresh, true, update);
        if (duplicates.length > 0) this.renderGroup('Already in your library', duplicates, fresh.length === 0, update);

        const buttons = contentEl.createDiv({ cls: 'librarian-modal-buttons' });
        importBtn = buttons.createEl('button', { cls: 'mod-cta' });
        importBtn.onclick = () => void this.runImport();
        update();
    }

    private renderGroup(label: string, rows: ImportRow[], open: boolean, onChange: () => void) {
        const group = this.contentEl.createEl('details', { cls: 'librarian-import-group' });
        group.open = open;
        group.createEl('summary', { text: `${label} (${rows.length})` });

        const boxes: HTMLInputElement[] = [];
        const allLabel = group.createEl('label', { cls: 'librarian-import-row librarian-import-all' });
        const all = allLabel.createEl('input', { type: 'checkbox' });
        allLabel.createSpan({ text: 'Select all' });
        const updateAll = () => {
            const count = rows.filter(row => row.selected).length;
            all.checked = count === rows.length;
            all.indeterminate = count > 0 && count < rows.length;
        };
        all.onchange = () => {
            rows.forEach((row, i) => {
                row.selected = all.checked;
                const box = boxes[i];
                if (box) box.checked = all.checked;
            });
            onChange();
        };

        const list = group.createDiv({ cls: 'librarian-import-list' });
        for (const row of rows) {
            const { book } = row;
            const el = list.createEl('label', { cls: 'librarian-import-row' });
            const box = el.createEl('input', { type: 'checkbox' });
            box.checked = row.selected;
            box.onchange = () => {
                row.selected = box.checked;
                updateAll();
                onChange();
            };
            boxes.push(box);

            const text = el.createDiv({ cls: 'librarian-import-text' });
            text.createDiv({ text: book.title });
            const details = [book.author, this.describeStatus(book)];
            if (row.duplicateOf) details.push(`matches "${row.duplicateOf}"`);
            text.createDiv({ text: details.filter(Boolean).join(' · '), cls: 'librarian-import-details' });
        }
        updateAll();
    }

    private describeStatus(book: BookData): string {
        const info = book.imported;
        if (!info) return '';
        const stars = info.rating > 0 ? ` ${'★'.repeat(info.rating)}` : '';
        if (info.currentlyReading) return `Reading${stars}`;
        if (info.readCount === 0) return `Unread${stars}`;
        return (info.dateRead ? `Read ${info.dateRead}` : 'Read') + stars;
    }

    private async runImport() {
        const books = this.rows.filter(row => row.selected).map(row => row.book);
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: 'Adding books' });
        const status = contentEl.createEl('p', { attr: { 'aria-live': 'polite' } });
        const progress = contentEl.createEl('progress', { cls: 'librarian-progress-bar', attr: { max: books.length.toString(), value: '0' } });
        const buttons = contentEl.createDiv({ cls: 'librarian-modal-buttons' });
        const button = buttons.createEl('button', { text: 'Stop' });
        button.onclick = () => {
            this.cancelled = true;
            button.disabled = true;
        };

        this.cancelled = false;
        let added = 0;
        const failed: string[] = [];
        for (const book of books) {
            if (this.cancelled) break;
            try {
                await writeBookNote(this.app, this.plugin, book);
                added++;
            } catch (error) {
                console.error(`Could not import ${book.title}`, error);
                failed.push(book.title);
            }
            const done = added + failed.length;
            status.setText(`${done} of ${books.length}`);
            progress.setAttribute('value', done.toString());
        }

        // The window may have been closed while notes were being written
        if (!contentEl.hasChildNodes()) return;
        contentEl.empty();
        contentEl.createEl('h2', { text: added + failed.length < books.length ? 'Import stopped' : 'Import finished' });
        contentEl.createEl('p', { text: `Added ${plural(added)}.` });
        if (failed.length > 0) {
            contentEl.createEl('p', { text: `Could not add ${plural(failed.length)}:`, cls: 'librarian-import-error' });
            const list = contentEl.createEl('ul');
            failed.forEach(title => list.createEl('li', { text: title }));
        }
        const doneButtons = contentEl.createDiv({ cls: 'librarian-modal-buttons' });
        const galleryBtn = doneButtons.createEl('button', { text: 'Open book gallery', cls: 'mod-cta' });
        galleryBtn.onclick = () => {
            this.close();
            void this.plugin.activateLibraryView();
        };
    }
}
