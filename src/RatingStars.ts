import { App, Notice, TFile } from 'obsidian';
import { MAX_RATING } from './BookUtils';

/** Draws a row of star buttons and returns them. Hovering or focusing a star previews that rating. */
export function createStars(parent: HTMLElement, current: number, onPick: (rating: number) => void): HTMLElement[] {
    const starsEl = parent.createDiv({ cls: 'librarian-rating-stars' });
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
        star.onclick = () => onPick(value);
        star.onmouseenter = () => fill(value);
        star.onfocus = () => fill(value);
        star.onblur = () => fill(current);
        stars.push(star);
    }
    starsEl.onmouseleave = () => fill(current);
    fill(current);
    return stars;
}

/** Saves a rating to the book's myRating property. 0 means not rated. */
export async function saveRating(app: App, file: TFile, rating: number): Promise<void> {
    try {
        await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
            fm['myRating'] = rating;
        });
        new Notice(rating > 0 ? `Rated ${rating} out of ${MAX_RATING}` : 'Rating removed');
    } catch (error) {
        console.error('Error saving rating', error);
        new Notice('Could not save the rating. Check the properties at the top of the note.');
    }
}
