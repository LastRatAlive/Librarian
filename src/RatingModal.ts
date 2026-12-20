import { App, Modal, Notice, TFile } from 'obsidian';
import { getRating, MAX_RATING } from './BookUtils';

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

        const starsEl = contentEl.createDiv({ cls: 'librarian-rating-stars' });
        const stars: HTMLElement[] = [];
        const fill = (count: number) => {
            stars.forEach((star, i) => {
                star.setText(i < count ? '★' : '☆');
                star.toggleClass('is-filled', i < count);
            });
        };

        for (let value = 1; value <= MAX_RATING; value++) {
            const star = starsEl.createEl('button', {
                cls: 'librarian-rating-star',
                attr: { 'aria-label': value === 1 ? '1 star' : `${value} stars` }
            });
            star.onclick = () => void this.save(value);
            star.onmouseenter = () => fill(value);
            star.onfocus = () => fill(value);
            stars.push(star);
        }
        starsEl.onmouseleave = () => fill(current);
        fill(current);

        if (current > 0) {
            const buttons = contentEl.createDiv({ cls: 'librarian-modal-buttons' });
            const clearBtn = buttons.createEl('button', { text: 'Remove rating' });
            clearBtn.onclick = () => void this.save(0);
        }

        // Start on the current rating so opening the picker doesn't preview a different one
        stars[Math.min(MAX_RATING, Math.max(1, current)) - 1]?.focus();
        fill(current);
    }

    private async save(rating: number) {
        this.close();
        try {
            await this.app.fileManager.processFrontMatter(this.file, (fm: Record<string, unknown>) => {
                fm['myRating'] = rating;
            });
            new Notice(rating > 0 ? `Rated ${rating} out of ${MAX_RATING}` : 'Rating removed');
        } catch (error) {
            console.error('Error saving rating', error);
            new Notice('Could not save the rating. Check the properties at the top of the note.');
        }
    }

    onClose() {
        this.contentEl.empty();
    }
}
