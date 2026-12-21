import { ItemView, WorkspaceLeaf, TFile } from 'obsidian';
import LibrarianPlugin from './main';
import { getCompletedReadCount, getLatestReadDate, getRating, MAX_RATING } from './BookUtils';
import { getReadingGoal } from './settings';

export const STATS_VIEW_TYPE = 'librarian-stats-view';

/** What the user has done with one of the book lists, kept so a redraw doesn't undo it. */
interface ListState {
    open: boolean;
    filter: string;
    showAll: boolean;
    scrollTop: number;
}

export class StatsView extends ItemView {
    plugin: LibrarianPlugin;
    private listStates: Map<string, ListState> = new Map();

    constructor(leaf: WorkspaceLeaf, plugin: LibrarianPlugin) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType(): string {
        return STATS_VIEW_TYPE;
    }

    getDisplayText(): string {
        return 'Reading stats';
    }

    getIcon(): string {
        return 'bar-chart';
    }

    onOpen(): Promise<void> {
        this.registerEvent(this.app.metadataCache.on('resolved', () => this.render()));
        this.render();
        return Promise.resolve();
    }

    render() {
        const container = this.containerEl.children[1];
        if (!container) return;

        // Redrawing replaces everything, so note the scroll position and which search box is in use
        const scrollTop = container.scrollTop;
        const focused = container.querySelector<HTMLInputElement>('.librarian-search-input:focus');
        const focusedList = focused?.dataset.list;
        const selection: [number | null, number | null] = [focused?.selectionStart ?? null, focused?.selectionEnd ?? null];
        container.empty();

        const header = container.createEl('div', { cls: 'nav-header' });
        header.createEl('div', { text: 'Reading stats', cls: 'nav-folder-title librarian-view-header' });

        const content = container.createEl('div', { cls: 'librarian-stats-view' });

        const allFiles = this.app.vault.getMarkdownFiles();

        const allBooks: TFile[] = [];
        const readBooks: TFile[] = [];
        const currentlyReading: TFile[] = [];
        const pagesData: { file: TFile, pages: number, totalPages: number }[] = [];
        const booksByYear: Record<string, TFile[]> = {};
        const ratedBooks: { file: TFile, rating: number }[] = [];
        let totalPagesRead = 0;
        let totalUniquePagesRead = 0;

        for (const file of allFiles) {
            const cache = this.app.metadataCache.getFileCache(file);
            const frontmatter = cache?.frontmatter;

            if (frontmatter?.['type'] === 'book') {
                allBooks.push(file);

                const rating = getRating(frontmatter);
                if (rating > 0) ratedBooks.push({ file, rating });

                const pagesStr = frontmatter['pages'] ? String(frontmatter['pages']) : '0';

                const readCount = getCompletedReadCount(frontmatter);
                const pages = parseInt(pagesStr) || 0;

                if (readCount > 0) {
                    readBooks.push(file);
                    totalPagesRead += (pages * readCount);
                    totalUniquePagesRead += pages;
                    if (pages > 0) {
                        pagesData.push({ file, pages, totalPages: pages * readCount });
                    }

                    let yearsRead: string[] = [];
                    if (frontmatter['readHistory'] && Array.isArray(frontmatter['readHistory'])) {
                        for (const session of (frontmatter['readHistory'] as { start: string, end: string }[])) {
                            if (session.end && session.end !== "DNF") {
                                const year = session.end.split('-')[0];
                                if (year) yearsRead.push(year);
                            }
                        }
                    }
                    if (yearsRead.length === 0) {
                        const dateStr = (frontmatter['dateRead'] || frontmatter['dateAdded']) as string | undefined;
                        if (typeof dateStr === 'string' && dateStr) {
                            const year = dateStr.split('-')[0];
                            if (year) yearsRead.push(year);
                        } else {
                            yearsRead.push("Unknown");
                        }
                    }

                    for (const year of new Set(yearsRead)) {
                        if (!booksByYear[year]) booksByYear[year] = [];
                        booksByYear[year].push(file);
                    }
                }

                if (frontmatter['currentlyReading'] === true || frontmatter['currentlyReading'] === 'true') {
                    currentlyReading.push(file);
                }
            }
        }

        // Render Stats
        this.renderStatCard(content, "Total books in library", allBooks.length.toString(), allBooks);
        this.renderStatCard(content, "Books read", readBooks.length.toString(), this.sortBooksByMostRecentlyRead(readBooks));
        this.renderStatCard(content, "Currently reading", currentlyReading.length.toString(), this.sortBooksByMostRecentlyRead(currentlyReading));

        // Custom Pages Render (Sorted by page count)
        const sortedPages = pagesData.sort((a, b) => b.pages - a.pages);
        this.renderStatCard(content, "Total pages read", totalPagesRead.toLocaleString(), sortedPages.map(p => p.file), (file) => {
            const data = sortedPages.find(sp => sp.file === file);
            return data ? `${data.pages} p.` : '';
        }, totalUniquePagesRead.toLocaleString());

        this.renderRatings(content, ratedBooks);
        this.renderReadingChallenge(content, booksByYear);

        // Lists can only scroll once they are in the page
        container.querySelectorAll<HTMLElement>('.librarian-stat-drilldown').forEach(listEl => {
            listEl.scrollTop = this.listStates.get(listEl.dataset.list ?? '')?.scrollTop ?? 0;
        });
        if (focusedList) {
            const input = Array.from(container.querySelectorAll<HTMLInputElement>('.librarian-search-input'))
                .find(el => el.dataset.list === focusedList);
            input?.focus({ preventScroll: true });
            input?.setSelectionRange(...selection);
        }
        container.scrollTop = scrollTop;
    }

    private getListState(key: string): ListState {
        let state = this.listStates.get(key);
        if (!state) {
            state = { open: false, filter: '', showAll: false, scrollTop: 0 };
            this.listStates.set(key, state);
        }
        return state;
    }

    private renderStatCard(container: HTMLElement, label: string, value: string, files: TFile[], subtextProvider?: (file: TFile) => string, subValue?: string, key = label) {
        const cardContainer = container.createEl('div', { cls: 'librarian-stat-card-container' });

        const card = cardContainer.createEl('div', { cls: 'librarian-stat-card' });

        card.createEl('div', { text: value, cls: 'librarian-stat-value' });

        if (subValue) {
            card.createEl('div', { text: `(${subValue} unique)`, cls: 'librarian-stat-subvalue' });
        }

        card.createEl('div', { text: label, cls: 'librarian-stat-label' });

        const state = this.getListState(key);
        const listEl = this.renderBookList(cardContainer, label, files, key, subtextProvider);
        card.toggleClass('is-open', state.open);

        // Toggle logic
        card.onclick = () => {
            state.open = !state.open;
            listEl.toggleClass('is-hidden', !state.open);
            card.toggleClass('is-open', state.open);
        };
    }

    /** Searchable list of books, hidden until its card or row is opened. */
    private renderBookList(container: HTMLElement, label: string, files: TFile[], key: string, subtextProvider?: (file: TFile) => string): HTMLElement {
        const state = this.getListState(key);
        const listEl = container.createEl('div', { cls: 'librarian-stat-drilldown', attr: { 'data-list': key } });
        listEl.toggleClass('is-hidden', !state.open);
        listEl.onscroll = () => {
            if (listEl.clientHeight > 0) state.scrollTop = listEl.scrollTop;
        };

        // Search Bar
        const searchContainer = listEl.createDiv({ cls: 'librarian-search-container' });
        const searchInput = searchContainer.createEl('input', {
            type: 'text',
            placeholder: `Search ${label.toLowerCase()}...`,
            cls: 'librarian-search-input',
            attr: { 'data-list': key }
        });
        searchInput.value = state.filter;

        const ul = listEl.createEl('ul');

        const showMoreBtn = listEl.createEl('button', { cls: 'librarian-show-more is-hidden' });

        const updateList = () => {
            ul.empty();
            const filtered = files.filter(f => f.basename.toLowerCase().includes(state.filter.toLowerCase()));
            const count = filtered.length;

            const limit = 50;
            const toShow = (state.showAll || count <= limit) ? filtered : filtered.slice(0, limit);

            const fragment = document.createDocumentFragment();
            for (const file of toShow) {
                const li = fragment.createEl('li');

                const link = li.createEl('a', { text: file.basename, cls: 'internal-link' });

                link.onclick = (e) => {
                    void this.app.workspace.getLeaf(e.ctrlKey || e.metaKey).openFile(file);
                };

                if (subtextProvider) {
                    li.createEl('span', { text: subtextProvider(file), cls: 'subtext' });
                }
            }
            ul.appendChild(fragment);

            if (!state.showAll && count > limit) {
                showMoreBtn.removeClass('is-hidden');
                showMoreBtn.setText(`Show all (${count - limit} more)`);
                showMoreBtn.onclick = () => {
                    state.showAll = true;
                    updateList();
                };
            } else {
                showMoreBtn.addClass('is-hidden');
            }

            if (count === 0) {
                ul.createEl('li', { text: 'No matches found', cls: 'librarian-no-matches' });
            }
        };

        searchInput.oninput = () => {
            state.filter = searchInput.value;
            state.showAll = false;
            updateList();
        };

        updateList();
        return listEl;
    }

    private renderRatings(container: HTMLElement, ratedBooks: { file: TFile, rating: number }[]) {
        if (ratedBooks.length === 0) return;

        const ratingsContainer = container.createEl('div', { cls: 'librarian-ratings-container' });
        ratingsContainer.createEl('div', { text: 'Ratings', cls: 'librarian-view-header librarian-ratings-header' });

        const ratings = new Map(ratedBooks.map(book => [book.file, book.rating]));
        const average = ratedBooks.reduce((sum, book) => sum + book.rating, 0) / ratedBooks.length;
        // Newest first within each rating, because sorting keeps the existing order for ties
        const sorted = this.sortBooksByMostRecentlyRead(ratedBooks.map(book => book.file))
            .sort((a, b) => (ratings.get(b) ?? 0) - (ratings.get(a) ?? 0));

        const countText = ratedBooks.length === 1 ? '1 book rated' : `${ratedBooks.length} books rated`;
        this.renderStatCard(ratingsContainer, `Average rating (${countText})`, `★ ${average.toFixed(2)}`, sorted,
            (file) => `★ ${ratings.get(file) ?? 0}`, undefined, 'Average rating');

        const breakdown = ratingsContainer.createEl('div', { cls: 'librarian-rating-breakdown' });
        // Half stars and other in-between ratings count towards the nearest whole star
        const toStars = (file: TFile) => Math.max(1, Math.round(ratings.get(file) ?? 0));
        for (let stars = MAX_RATING; stars >= 1; stars--) {
            const files = sorted.filter(file => toStars(file) === stars);
            const label = stars === 1 ? '1 star' : `${stars} stars`;

            const row = breakdown.createEl('button', {
                cls: 'librarian-rating-row',
                attr: { 'aria-label': `${label}: ${files.length === 1 ? '1 book' : `${files.length} books`}`, 'aria-expanded': 'false' }
            });
            row.createEl('span', { text: `${stars} ★`, cls: 'librarian-rating-row-label' });
            row.createEl('progress', {
                cls: 'librarian-progress-bar',
                attr: { value: files.length.toString(), max: ratedBooks.length.toString() }
            });
            row.createEl('span', { text: files.length.toString(), cls: 'librarian-rating-row-count' });

            if (files.length === 0) {
                row.disabled = true;
                continue;
            }

            const listEl = this.renderBookList(breakdown, `${stars}-star books`, files, `${stars}-star books`);
            row.setAttribute('aria-expanded', String(!listEl.hasClass('is-hidden')));
            row.onclick = () => {
                const state = this.getListState(`${stars}-star books`);
                state.open = !state.open;
                listEl.toggleClass('is-hidden', !state.open);
                row.setAttribute('aria-expanded', String(state.open));
            };
        }
    }

    private renderReadingChallenge(container: HTMLElement, booksByYear: Record<string, TFile[]>) {
        const challengeContainer = container.createEl('div', { cls: 'librarian-challenge-container' });
        const heading = challengeContainer.createEl('div', { cls: 'librarian-challenge-heading' });
        heading.createEl('div', { text: 'Reading challenge', cls: 'librarian-view-header' });
        const yearButton = heading.createEl('button', { text: 'Year in books', cls: 'librarian-year-link' });
        yearButton.onclick = () => void this.plugin.activateYearView();

        const currentYear = new Date().getFullYear().toString();
        const thisYearBooks = this.sortBooksByMostRecentlyRead(booksByYear[currentYear] || []);
        const goal = getReadingGoal(this.plugin.settings, currentYear);

        if (goal) {
            const progressContainer = challengeContainer.createEl('div', { cls: 'librarian-challenge-progress' });
            progressContainer.createEl('div', { text: `${currentYear} Goal: ${thisYearBooks.length} / ${goal} books`, cls: 'librarian-challenge-text' });

            const progressBar = progressContainer.createEl('progress', { cls: 'librarian-progress-bar' });
            progressBar.setAttribute('value', thisYearBooks.length.toString());
            progressBar.setAttribute('max', goal.toString());
        }

        this.renderStatCard(challengeContainer, `Books read in ${currentYear}`, thisYearBooks.length.toString(), thisYearBooks);

        const years = Object.keys(booksByYear).filter(y => y !== currentYear && y !== "Unknown").sort((a, b) => b.localeCompare(a));
        if (years.length > 0) {
            challengeContainer.createEl('div', { text: 'Previous years', cls: 'librarian-view-header librarian-historical-header', attr: { style: 'margin-top: 1.5rem;' } });
            for (const year of years) {
                const yearBooks = this.sortBooksByMostRecentlyRead(booksByYear[year] || []);
                if (yearBooks && yearBooks.length > 0) {
                    const yearGoal = getReadingGoal(this.plugin.settings, year);
                    const value = yearGoal ? `${yearBooks.length} / ${yearGoal}` : yearBooks.length.toString();
                    this.renderStatCard(challengeContainer, `Books read in ${year}`, value, yearBooks, undefined, undefined, `Books read in ${year}`);
                }
            }
        }
        
        const unknownYearBooks = booksByYear["Unknown"];
        if (unknownYearBooks && unknownYearBooks.length > 0) {
            const sortedUnknown = this.sortBooksByMostRecentlyRead(unknownYearBooks);
            this.renderStatCard(challengeContainer, `Books read in unknown year`, sortedUnknown.length.toString(), sortedUnknown);
        }
    }

    private sortBooksByMostRecentlyRead(books: TFile[]): TFile[] {
        // Create a copy to avoid mutating the original array
        return [...books].sort((a, b) => {
            const dateA = getLatestReadDate(this.app.metadataCache.getFileCache(a)?.frontmatter);
            const dateB = getLatestReadDate(this.app.metadataCache.getFileCache(b)?.frontmatter);

            if (!dateA && !dateB) return 0;
            if (!dateA) return 1; // a goes to bottom
            if (!dateB) return -1; // b goes to bottom

            return dateB.localeCompare(dateA); // most recent on top
        });
    }
}
