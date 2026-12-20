import { App, TFile } from 'obsidian';
import { toDisplayText } from './BookUtils';

/** The details used to tell whether two entries are the same book. */
export interface BookIdentity {
    title: string;
    author: string;
    isbn: string;
    id: string;
    /** For example "Mistborn, #3" */
    series?: string;
}

/** Lowercase letters and digits only, so accents, spacing and punctuation don't matter. */
function simplify(text: string): string {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

interface SimpleTitle {
    /** Everything except the series in brackets. */
    full: string;
    /** The parts before and after the colon. Both are empty if there isn't one. */
    main: string;
    subtitle: string;
}

/** "Star Wars: Thrawn (Thrawn, #1)" gives full "starwarsthrawn", main "starwars" and subtitle "thrawn". */
function simplifyTitle(title: string): SimpleTitle {
    const clean = (text: string) => simplify(text.trim().replace(/^(the|an?)\s+/i, ''));
    const withoutSeries = title.replace(/\([^)]*\)/g, ' ');
    // Some titles are nothing but brackets
    const text = clean(withoutSeries) ? withoutSeries : title;
    const colon = text.indexOf(':');
    const main = colon === -1 ? '' : clean(text.slice(0, colon));
    const subtitle = colon === -1 ? '' : clean(text.slice(colon + 1));
    return { full: clean(text), main, subtitle };
}

/** True if the titles are the same, or one is just the main title or subtitle of the other. */
function isSameTitle(a: SimpleTitle, b: SimpleTitle): boolean {
    if (!a.full || !b.full) return false;
    if (a.full === b.full) return true;
    // Two different subtitles mean different books, as in "Star Wars: Thrawn" and "Star Wars: Phasma"
    if (a.main && b.main) return false;
    return a.main ? [a.main, a.subtitle].includes(b.full) : [b.main, b.subtitle].includes(a.full);
}

/** Splits an author line into people, and each person into the words of their name. */
function splitAuthors(authors: string): string[][] {
    return authors.split(/,|;|&|\band\b/i)
        .map(name => name.split(/[\s.]+/).map(simplify).filter(word => word && !/^(jr|sr|[ivx]+)$/.test(word)))
        .filter(words => words.length > 0);
}

/**
 * Sources write names differently: "Kurt Vonnegut Jr.", "Liu Cixin" and "Cixin Liu", or with
 * initials. It's enough for the last word of one name to appear in the other. Any shared author
 * counts, since one source may list more of them than another.
 */
function isSameAuthor(first: string[][], second: string[][]): boolean {
    // With no author to compare, the title has to be enough
    if (first.length === 0 || second.length === 0) return true;
    const overlaps = (a: string[], b: string[]) => b.includes(a[a.length - 1] ?? '') || a.includes(b[b.length - 1] ?? '');
    return first.some(a => second.some(b => overlaps(a, b)));
}

/** "The Hero of Ages (Mistborn, #3)" gives "3". Returns '' if there is no number. */
function getSeriesNumber(text: string): string {
    return /(?:#|,\s*)(\d+(?:\.\d+)?)\)?\s*$/.exec(text)?.[1] ?? '';
}

/** Converts an ISBN to its 13 digit form. Returns '' if it isn't a usable ISBN. */
export function normalizeIsbn(isbn: string): string {
    const text = isbn.replace(/[^0-9xX]/g, '').toUpperCase();
    if (/^\d{13}$/.test(text)) return text;
    if (!/^\d{9}[\dX]$/.test(text)) return '';

    const digits = `978${text.slice(0, 9)}`;
    const sum = Array.from(digits).reduce((total, digit, i) => total + Number(digit) * (i % 2 === 0 ? 1 : 3), 0);
    return `${digits}${(10 - (sum % 10)) % 10}`;
}

/** A book's details in the form used for comparing, worked out once because imports compare a lot of books. */
interface PreparedBook {
    name: string;
    id: string;
    isbn: string;
    authors: string[][];
    seriesNumber: string;
    title: SimpleTitle;
    fileTitle: SimpleTitle;
}

function prepare(book: BookIdentity, name: string): PreparedBook {
    return {
        name,
        id: book.id,
        isbn: normalizeIsbn(book.isbn),
        authors: splitAuthors(book.author),
        // Only trust a number in brackets at the end of a name, since titles can end in numbers too
        seriesNumber: getSeriesNumber(book.series || (/\([^()]*\)\s*$/.exec(name)?.[0] ?? '')),
        title: simplifyTitle(book.title),
        fileTitle: simplifyTitle(name)
    };
}

/**
 * How sure we are that a book is the one in an existing note: 0 is no match, 3 is certain.
 * The file name counts as well as the title, because some notes only have the series as their
 * title, such as "Star Wars" for a file called "Thrawn (Star Wars Thrawn, 1)".
 */
function compare(book: PreparedBook, existing: PreparedBook): number {
    if (book.id && book.id === existing.id) return 3;
    if (book.isbn && book.isbn === existing.isbn) return 3;

    const { title: wanted } = book;
    const { title, fileTitle: file } = existing;
    const sameFileTitle = wanted.full !== '' && wanted.full === file.full;

    if (!isSameAuthor(book.authors, existing.authors)) {
        // Notes sometimes have the wrong author, so trust a title that is too long to be a coincidence
        const sameTitle = sameFileTitle || wanted.full === title.full;
        return sameTitle && wanted.full.length >= 12 ? 1 : 0;
    }

    if (sameFileTitle) return 2;
    // Different books in a series can share part of a title, as in "Thrawn" and "Thrawn: Treason"
    if (book.seriesNumber && existing.seriesNumber && book.seriesNumber !== existing.seriesNumber) return 0;

    if (isSameTitle(wanted, file)) return 2;
    if (!wanted.full || !isSameTitle(wanted, title)) return 0;
    if (wanted.full === title.full) return 1;

    // Only part of the title matched, so the file name mustn't say it's a different book
    const fileAgrees = file.full === title.full || file.full.startsWith(wanted.full) || wanted.full.startsWith(file.full);
    return fileAgrees ? 1 : 0;
}

export function matchBook(book: BookIdentity, existing: BookIdentity, fileName: string): number {
    return compare(prepare(book, book.title), prepare(existing, fileName));
}

/** The books already in the vault, ready to be searched for matches. */
export class ExistingBooks {
    private books: { prepared: PreparedBook, file: TFile | null }[] = [];

    constructor(app: App) {
        for (const file of app.vault.getMarkdownFiles()) {
            const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
            if (frontmatter?.['type'] !== 'book') continue;

            const identity: BookIdentity = {
                title: toDisplayText(frontmatter['title']) || file.basename,
                author: toDisplayText(frontmatter['author']),
                isbn: toDisplayText(frontmatter['isbn']),
                id: toDisplayText(frontmatter['id'])
            };
            this.books.push({ prepared: prepare(identity, file.basename), file });
        }
    }

    /** Adds a book that isn't in the vault yet, so later ones can match it too. */
    add(book: BookIdentity, name: string) {
        this.books.push({ prepared: prepare(book, name), file: null });
    }

    /** Returns the best match, or null if there isn't one. */
    find(book: BookIdentity): { name: string, file: TFile | null } | null {
        const wanted = prepare(book, book.title);
        let best: { prepared: PreparedBook, file: TFile | null } | null = null;
        let bestScore = 0;
        for (const existing of this.books) {
            const score = compare(wanted, existing.prepared);
            if (score > bestScore) {
                best = existing;
                bestScore = score;
            }
        }
        return best ? { name: best.prepared.name, file: best.file } : null;
    }
}

/** Finds the book already in the vault that matches best, or null if there isn't one. */
export function findExistingBook(app: App, book: BookIdentity): TFile | null {
    return new ExistingBooks(app).find(book)?.file ?? null;
}
