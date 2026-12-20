import { ItemView, WorkspaceLeaf, TFile, debounce } from 'obsidian';
import LibrarianPlugin from './main';
import { getCompletedReadCount, getLatestReadDate, getRating, MAX_RATING } from './BookUtils';
import { RatingModal } from './RatingModal';

export const LIBRARY_VIEW_TYPE = 'librarian-library-view';

type StatusFilter = 'all' | 'reading' | 'finished' | 'unread';
type SortOrder = 'recent' | 'added' | 'title' | 'author' | 'rating';

/** Kept on the plugin so the grid looks the same when you come back to it from a note. */
export interface LibraryState {
    search: string;
    status: StatusFilter;
    sort: SortOrder;
    shelf: string;
    scrollTop: number;
}

export const DEFAULT_LIBRARY_STATE: LibraryState = {
    search: '',
    status: 'all',
    sort: 'recent',
    shelf: '',
    scrollTop: 0
};

interface LibraryBook {
    file: TFile;
    title: string;
    author: string;
    cover: string;
    rating: number;
    reading: boolean;
    finished: boolean;
    shelves: string[];
    lastRead: string;
    dateAdded: string;
}

const STATUS_LABELS: Record<StatusFilter, string> = {
    all: 'All',
    reading: 'Reading',
    finished: 'Finished',
    unread: 'Unread'
};

const SORT_LABELS: Record<SortOrder, string> = {
    recent: 'Recently read',
    added: 'Recently added',
    title: 'Title',
    author: 'Author',
    rating: 'Rating'
};

/** Turns a frontmatter value into plain text, e.g. "[[Authors/Frank Herbert|Frank Herbert]]" into "Frank Herbert". */
function toDisplayText(value: unknown): string {
    if (Array.isArray(value)) return value.map(toDisplayText).filter(Boolean).join(', ');
    if (typeof value === 'number') return value.toString();
    if (typeof value !== 'string') return '';
    return value
        .replace(/\[\[([^\]]+)\]\]/g, (_match, link: string) => link.split('|').pop()?.split('/').pop() ?? link)
        .trim();
}

export class LibraryView extends ItemView {
    plugin: LibrarianPlugin;
    private books: LibraryBook[] = [];
    // Cards are reused between renders so covers don't flicker or reload
    private cards: Map<string, { signature: string, el: HTMLElement }> = new Map();
    private countEl: HTMLElement;
    private statusButtons: Map<StatusFilter, HTMLElement> = new Map();
    private shelfSelect: HTMLSelectElement;
    private scrollEl: HTMLElement;
    private gridEl: HTMLElement;
    private emptyEl: HTMLElement;
    private scrollRestored = false;

    constructor(leaf: WorkspaceLeaf, plugin: LibrarianPlugin) {
        super(leaf);
        this.plugin = plugin;
        // Lets a book open in this tab, so the back button returns to the gallery
        this.navigation = true;
    }

    getViewType(): string {
        return LIBRARY_VIEW_TYPE;
    }

    getDisplayText(): string {
        return 'Book gallery';
    }

    getIcon(): string {
        return 'layout-grid';
    }

    onOpen(): Promise<void> {
        this.buildLayout();
        this.refresh();

        const refreshSoon = debounce(() => this.refresh(), 300, true);
        this.registerEvent(this.app.metadataCache.on('resolved', refreshSoon));
        this.registerEvent(this.app.vault.on('delete', refreshSoon));
        this.registerEvent(this.app.vault.on('rename', refreshSoon));

        this.registerDomEvent(this.scrollEl, 'scroll', () => this.rememberScroll());
        // Go back to the saved position each time the gallery comes into view
        const observer = new ResizeObserver(() => {
            const isVisible = this.scrollEl.clientHeight > 0;
            if (isVisible && !this.scrollRestored) this.scrollEl.scrollTop = this.state.scrollTop;
            this.scrollRestored = isVisible;
        });
        observer.observe(this.scrollEl);
        this.register(() => observer.disconnect());
        return Promise.resolve();
    }

    onClose(): Promise<void> {
        this.cards.clear();
        return Promise.resolve();
    }

    /** Does nothing while the gallery is hidden or newly opened, because its position reads as 0 then. */
    private rememberScroll() {
        if (this.scrollRestored && this.scrollEl.clientHeight > 0) this.state.scrollTop = this.scrollEl.scrollTop;
    }

    private get state(): LibraryState {
        return this.plugin.libraryState;
    }

    private buildLayout() {
        const container = this.contentEl;
        container.empty();
        container.addClass('librarian-library-view');

        const toolbar = container.createDiv({ cls: 'librarian-library-toolbar' });
        const searchInput = toolbar.createEl('input', {
            type: 'search',
            placeholder: 'Search title or author...',
            cls: 'librarian-library-search'
        });
        searchInput.value = this.state.search;
        searchInput.oninput = () => {
            this.state.search = searchInput.value;
            this.applyFilters();
        };

        const statusGroup = toolbar.createDiv({ cls: 'librarian-library-statuses' });
        for (const status of Object.keys(STATUS_LABELS) as StatusFilter[]) {
            const button = statusGroup.createEl('button', { cls: 'librarian-library-status' });
            button.onclick = () => {
                this.state.status = status;
                this.applyFilters();
            };
            this.statusButtons.set(status, button);
        }

        const selects = toolbar.createDiv({ cls: 'librarian-library-selects' });
        const sortSelect = selects.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Sort books by' } });
        for (const [value, label] of Object.entries(SORT_LABELS)) {
            sortSelect.createEl('option', { value, text: label });
        }
        sortSelect.value = this.state.sort;
        sortSelect.onchange = () => {
            this.state.sort = sortSelect.value as SortOrder;
            this.applyFilters();
        };

        this.shelfSelect = selects.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Filter by shelf' } });
        this.shelfSelect.onchange = () => {
            this.state.shelf = this.shelfSelect.value;
            this.applyFilters();
        };

        this.countEl = selects.createDiv({ cls: 'librarian-library-count' });

        this.scrollEl = container.createDiv({ cls: 'librarian-library-scroll' });
        this.gridEl = this.scrollEl.createDiv({ cls: 'librarian-library-grid' });
        this.emptyEl = this.scrollEl.createDiv({ cls: 'librarian-library-empty' });
    }

    /** Re-reads every book from the vault. */
    private refresh() {
        this.books = [];
        for (const file of this.app.vault.getMarkdownFiles()) {
            const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
            if (frontmatter?.['type'] === 'book') {
                this.books.push(this.readBook(file, frontmatter));
            }
        }

        const currentPaths = new Set(this.books.map(book => book.file.path));
        for (const path of this.cards.keys()) {
            if (!currentPaths.has(path)) this.cards.delete(path);
        }

        this.updateShelfOptions();
        this.applyFilters(true);
    }

    private readBook(file: TFile, frontmatter: Record<string, unknown>): LibraryBook {
        const shelf = frontmatter['shelf'];
        const shelves = (Array.isArray(shelf) ? shelf : [shelf]).filter((s): s is string => typeof s === 'string' && s !== '');
        const reading = frontmatter['currentlyReading'] === true || frontmatter['currentlyReading'] === 'true';

        return {
            file,
            title: toDisplayText(frontmatter['title']) || file.basename,
            author: toDisplayText(frontmatter['author']),
            cover: this.getCoverUrl(frontmatter['image'] || frontmatter['cover'], file),
            rating: getRating(frontmatter),
            reading,
            finished: getCompletedReadCount(frontmatter) > 0,
            shelves,
            lastRead: getLatestReadDate(frontmatter),
            dateAdded: toDisplayText(frontmatter['dateAdded'])
        };
    }

    private getCoverUrl(value: unknown, book: TFile): string {
        if (typeof value !== 'string' || !value.trim()) return '';
        const cover = value.trim();

        if (/^https?:\/\//i.test(cover)) {
            // The medium size is plenty for a thumbnail and much quicker to load
            return cover.replace(/^(https?:\/\/covers\.openlibrary\.org\/.+)-L\.jpg$/i, '$1-M.jpg');
        }

        // Otherwise treat it as an image in the vault
        const path = cover.replace(/^!?\[\[|\]\]$/g, '').split('|')[0] ?? '';
        const image = this.app.metadataCache.getFirstLinkpathDest(path, book.path);
        return image ? this.app.vault.getResourcePath(image) : '';
    }

    private updateShelfOptions() {
        const shelves = Array.from(new Set(this.books.flatMap(book => book.shelves))).sort((a, b) => a.localeCompare(b));
        if (!shelves.includes(this.state.shelf)) this.state.shelf = '';

        this.shelfSelect.empty();
        this.shelfSelect.createEl('option', { value: '', text: 'All shelves' });
        for (const shelf of shelves) {
            this.shelfSelect.createEl('option', { value: shelf, text: shelf });
        }
        this.shelfSelect.value = this.state.shelf;
        this.shelfSelect.toggleClass('is-hidden', shelves.length === 0);
    }

    private matchesStatus(book: LibraryBook, status: StatusFilter): boolean {
        switch (status) {
            case 'reading': return book.reading;
            case 'finished': return book.finished;
            case 'unread': return !book.reading && !book.finished;
            default: return true;
        }
    }

    private compareBooks(a: LibraryBook, b: LibraryBook): number {
        let result = 0;
        switch (this.state.sort) {
            case 'recent':
                result = Number(b.reading) - Number(a.reading) || b.lastRead.localeCompare(a.lastRead);
                break;
            case 'added':
                result = b.dateAdded.localeCompare(a.dateAdded);
                break;
            case 'author':
                // Books without an author go last
                result = Number(!a.author) - Number(!b.author) || a.author.localeCompare(b.author);
                break;
            case 'rating':
                result = b.rating - a.rating;
                break;
        }
        return result || a.title.localeCompare(b.title);
    }

    private applyFilters(keepScroll = false) {
        const words = this.state.search.toLowerCase().split(/\s+/).filter(Boolean);
        const matching = this.books.filter(book => {
            if (this.state.shelf && !book.shelves.includes(this.state.shelf)) return false;
            const text = `${book.title} ${book.author}`.toLowerCase();
            return words.every(word => text.includes(word));
        });

        for (const [status, button] of this.statusButtons) {
            const count = matching.filter(book => this.matchesStatus(book, status)).length;
            button.setText(`${STATUS_LABELS[status]} ${count}`);
            button.toggleClass('is-active', status === this.state.status);
            button.setAttribute('aria-pressed', String(status === this.state.status));
        }

        const visible = matching
            .filter(book => this.matchesStatus(book, this.state.status))
            .sort((a, b) => this.compareBooks(a, b));

        if (!keepScroll) this.state.scrollTop = 0;
        else this.rememberScroll();
        this.showCards(visible.map(book => this.getCard(book)));
        this.countEl.setText(visible.length === 1 ? '1 book' : `${visible.length} books`);

        this.emptyEl.toggleClass('is-hidden', visible.length > 0);
        this.emptyEl.setText(this.books.length === 0
            ? 'No books yet. Use the "add book" command to add your first one.'
            : 'No books match your search and filters.');

        this.scrollEl.scrollTop = this.state.scrollTop;
    }

    /** Updates the grid while leaving cards that haven't changed in place, so it doesn't lose its scroll position. */
    private showCards(cards: HTMLElement[]) {
        const wanted = new Set<Element>(cards);
        for (const el of Array.from(this.gridEl.children)) {
            if (!wanted.has(el)) el.remove();
        }

        let next = this.gridEl.firstElementChild;
        for (const card of cards) {
            if (card === next) {
                next = next.nextElementSibling;
            } else {
                this.gridEl.insertBefore(card, next);
            }
        }
    }

    private getCard(book: LibraryBook): HTMLElement {
        const signature = JSON.stringify([book.title, book.author, book.cover, book.rating, book.reading]);
        const cached = this.cards.get(book.file.path);
        if (cached && cached.signature === signature) return cached.el;

        const el = this.createCard(book);
        this.cards.set(book.file.path, { signature, el });
        return el;
    }

    private createCard(book: LibraryBook): HTMLElement {
        const label = book.author ? `${book.title} by ${book.author}` : book.title;
        const card = document.createDocumentFragment().createDiv({ cls: 'librarian-book-card', attr: { role: 'link', tabindex: '0', 'aria-label': label } });

        const open = (newTab: boolean) => {
            void this.app.workspace.getLeaf(newTab ? 'tab' : false).openFile(book.file);
        };
        card.onclick = (e) => open(e.ctrlKey || e.metaKey);
        card.onauxclick = (e) => {
            if (e.button === 1) open(true);
        };
        card.onkeydown = (e) => {
            if (e.key === 'Enter') open(e.ctrlKey || e.metaKey);
        };

        const coverEl = card.createDiv({ cls: 'librarian-book-cover' });

        // The placeholder sits behind the cover, so it shows while loading and if there is no image
        const placeholder = coverEl.createDiv({ cls: 'librarian-book-placeholder' });
        placeholder.createDiv({ text: book.title, cls: 'librarian-book-placeholder-title' });
        placeholder.createDiv({ text: book.author, cls: 'librarian-book-placeholder-author' });

        if (book.cover) {
            const img = coverEl.createEl('img', { attr: { alt: '', loading: 'lazy', decoding: 'async' } });
            img.onerror = () => img.remove();
            img.onload = () => {
                // Open Library sends a 1x1 image when it has no cover
                if (img.naturalWidth <= 1) img.remove();
                else img.addClass('is-loaded');
            };
            img.src = book.cover;
        }

        if (book.reading) coverEl.createDiv({ text: 'Reading', cls: 'librarian-book-badge' });

        card.createDiv({ text: book.title, cls: 'librarian-book-title' });
        if (book.author) card.createDiv({ text: book.author, cls: 'librarian-book-author' });
        this.addRatingButton(card, book);
        return card;
    }

    private addRatingButton(card: HTMLElement, book: LibraryBook) {
        const stars = Math.round(book.rating);
        const button = card.createEl('button', {
            text: '★'.repeat(stars) + '☆'.repeat(MAX_RATING - stars),
            cls: 'librarian-book-rating',
            attr: { 'aria-label': book.rating > 0 ? `Rated ${book.rating} out of ${MAX_RATING}. Change rating` : 'Rate this book' }
        });
        button.toggleClass('is-unrated', book.rating === 0);

        // Keep the card underneath from opening the note
        button.onclick = (e) => {
            e.stopPropagation();
            new RatingModal(this.app, book.file).open();
        };
        button.onauxclick = (e) => e.stopPropagation();
        button.onkeydown = (e) => e.stopPropagation();
    }
}
