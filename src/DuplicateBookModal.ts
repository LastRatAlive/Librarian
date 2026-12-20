import { App, Modal, TFile } from 'obsidian';
import { toDisplayText } from './BookUtils';

/** Asks what to do when a book being added looks like one that is already in the vault. */
export class DuplicateBookModal extends Modal {
    private existing: TFile;
    private onAddAnyway: () => void;

    constructor(app: App, existing: TFile, onAddAnyway: () => void) {
        super(app);
        this.existing = existing;
        this.onAddAnyway = onAddAnyway;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();

        const frontmatter = this.app.metadataCache.getFileCache(this.existing)?.frontmatter;
        const author = toDisplayText(frontmatter?.['author']);

        contentEl.createEl('h2', { text: 'You may already have this book' });
        contentEl.createEl('p', { text: author ? `${this.existing.basename} by ${author}` : this.existing.basename });
        contentEl.createEl('p', { text: this.existing.path, cls: 'librarian-duplicate-path' });

        const buttons = contentEl.createDiv({ cls: 'librarian-modal-buttons librarian-duplicate-buttons' });
        const addBtn = buttons.createEl('button', { text: 'Add anyway' });
        addBtn.onclick = () => {
            this.close();
            this.onAddAnyway();
        };
        const openBtn = buttons.createEl('button', { text: 'Open existing note', cls: 'mod-cta' });
        openBtn.onclick = () => {
            this.close();
            void this.app.workspace.getLeaf(false).openFile(this.existing);
        };
        openBtn.focus();
    }

    onClose() {
        this.contentEl.empty();
    }
}
