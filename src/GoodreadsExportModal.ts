import { Modal, Setting, TFile } from 'obsidian';
import { toLocalDateString } from './BookUtils';
import { getReview, GoodreadsRow, hasIsbn, toGoodreadsCsv, toGoodreadsRow } from './GoodreadsExport';

const plural = (count: number) => count === 1 ? '1 book' : `${count} books`;

/** Saves the library as a file that can be uploaded on the Goodreads import page. */
export class GoodreadsExportModal extends Modal {
    private includeReviews = false;

    onOpen() {
        const { contentEl } = this;
        contentEl.createEl('h2', { text: 'Export to Goodreads' });

        const books = this.getBooks();
        if (books.length === 0) {
            contentEl.createEl('p', { text: 'There are no books in your library yet.' });
            return;
        }

        const rows = books.map(({ file, frontmatter }) => toGoodreadsRow(frontmatter, file.basename));
        contentEl.createEl('p', { text: `This saves ${plural(books.length)} to a file in your vault, with ratings, shelves and read dates. Your notes aren't changed and nothing is sent to Goodreads.` });
        this.renderMissingIsbns(rows);

        new Setting(contentEl)
            .setName('Include reviews')
            .setDesc('Adds the text under the review heading in each note. Reviews can be public on Goodreads.')
            .addToggle(toggle => toggle
                .setValue(this.includeReviews)
                .onChange(value => { this.includeReviews = value; }));

        const buttons = contentEl.createDiv({ cls: 'librarian-modal-buttons' });
        const saveBtn = buttons.createEl('button', { text: 'Save file', cls: 'mod-cta' });
        saveBtn.onclick = () => {
            saveBtn.disabled = true;
            void this.save(books);
        };
    }

    onClose() {
        this.contentEl.empty();
    }

    private getBooks() {
        const books: { file: TFile, frontmatter: Record<string, unknown> }[] = [];
        for (const file of this.app.vault.getMarkdownFiles()) {
            const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
            if (frontmatter?.['type'] === 'book') books.push({ file, frontmatter });
        }
        return books;
    }

    private renderMissingIsbns(rows: GoodreadsRow[]) {
        const missing = rows.filter(row => !hasIsbn(row));
        if (missing.length === 0) return;
        const details = this.contentEl.createEl('details', { cls: 'librarian-import-group' });
        details.createEl('summary', { text: `${plural(missing.length)} without an ISBN` });
        details.createEl('p', { text: 'These are in the file too, but Goodreads may not find them. You might have to add them there yourself.' });
        const list = details.createDiv({ cls: 'librarian-import-list' });
        for (const row of missing) {
            const text = list.createDiv({ cls: 'librarian-import-row' }).createDiv({ cls: 'librarian-import-text' });
            text.createDiv({ text: row['Title'] });
            text.createDiv({ text: row['Author'], cls: 'librarian-import-details' });
        }
    }

    private async save(books: { file: TFile, frontmatter: Record<string, unknown> }[]) {
        const { contentEl } = this;
        try {
            const rows: GoodreadsRow[] = [];
            for (const { file, frontmatter } of books) {
                const review = this.includeReviews ? getReview(await this.app.vault.cachedRead(file)) : '';
                rows.push(toGoodreadsRow(frontmatter, file.basename, review));
            }
            const path = await this.getFreePath();
            await this.app.vault.create(path, toGoodreadsCsv(rows));

            contentEl.empty();
            contentEl.createEl('h2', { text: 'File saved' });
            contentEl.createEl('p', { text: `Saved ${plural(rows.length)} to the top folder of your vault:` });
            contentEl.createEl('p', { text: path, cls: 'librarian-export-path' });
            const next = contentEl.createEl('p', { text: 'To add them to Goodreads, upload the file on the ' });
            next.createEl('a', { text: 'Goodreads import page', href: 'https://www.goodreads.com/review/import' });
            next.appendText('. You can delete the file afterwards.');
        } catch (error) {
            console.error('Could not export to Goodreads', error);
            contentEl.empty();
            contentEl.createEl('h2', { text: 'Export to Goodreads' });
            contentEl.createEl('p', { text: 'The file could not be saved.', cls: 'librarian-import-error' });
        }
    }

    private async getFreePath(): Promise<string> {
        const name = `goodreads-export-${toLocalDateString()}`;
        let path = `${name}.csv`;
        for (let i = 1; await this.app.vault.adapter.exists(path); i++) path = `${name}-${i}.csv`;
        return path;
    }
}
