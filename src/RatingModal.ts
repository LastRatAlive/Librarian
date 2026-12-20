import { App, Modal, TFile } from 'obsidian';
import { getRating, MAX_RATING } from './BookUtils';
import { createStars, saveRating } from './RatingStars';

/** Lets the user pick a star rating, which is saved to the book's myRating property. */
export class RatingModal extends Modal {
    file: TFile;

    constructor(app: App, file: TFile) {
        super(app);
        this.file = file;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();

        const frontmatter = this.app.metadataCache.getFileCache(this.file)?.frontmatter;
        const title = typeof frontmatter?.['title'] === 'string' ? frontmatter['title'] : this.file.basename;
        const current = Math.round(getRating(frontmatter));

        contentEl.createEl('h2', { text: 'Rate book' });
        contentEl.createEl('p', { text: title, cls: 'librarian-rating-book' });

        const pick = (rating: number) => {
            this.close();
            void saveRating(this.app, this.file, rating);
        };
        const stars = createStars(contentEl, current, pick);

        if (current > 0) {
            const buttons = contentEl.createDiv({ cls: 'librarian-modal-buttons' });
            const clearBtn = buttons.createEl('button', { text: 'Remove rating' });
            clearBtn.onclick = () => pick(0);
        }

        // Start on the current rating so opening the picker doesn't preview a different one
        if (current > 0) stars[Math.min(MAX_RATING, current) - 1]?.focus();
    }

    onClose() {
        this.contentEl.empty();
    }
}
