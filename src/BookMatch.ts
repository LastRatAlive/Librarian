import { App, TFile } from 'obsidian';
import { toDisplayText } from './BookUtils';

/** The details used to tell whether two entries are the same book. */
export interface BookIdentity {
    title: string;
    author: string;
    isbn: string;
    id: string;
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

function isSameAuthor(a: string, b: string): boolean {
    const names = (text: string) => text.split(/,|;|&|\band\b/i).map(simplify).filter(Boolean);
    const first = names(a);
    const second = names(b);
    // With no author to compare, the title has to be enough
    if (first.length === 0 || second.length === 0) return true;
    return first.some(name => second.includes(name));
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

/**
 * How sure we are that a book is the one in an existing note: 0 is no match, 3 is certain.
 * The file name counts as well as the title, because some notes only have the series as their
 * title, such as "Star Wars" for a file called "Thrawn (Star Wars Thrawn, 1)".
 */
export function matchBook(book: BookIdentity, existing: BookIdentity, fileName: string): number {
    if (book.id && book.id === existing.id) return 3;
    const isbn = normalizeIsbn(book.isbn);
    if (isbn && isbn === normalizeIsbn(existing.isbn)) return 3;
    if (!isSameAuthor(book.author, existing.author)) return 0;

    const wanted = simplifyTitle(book.title);
    const title = simplifyTitle(existing.title);
    const file = simplifyTitle(fileName);
    if (isSameTitle(wanted, file)) return 2;
    if (!wanted.full || !isSameTitle(wanted, title)) return 0;
    if (wanted.full === title.full) return 1;

    // Only part of the title matched, so the file name mustn't say it's a different book
    const fileAgrees = file.full === title.full || file.full.startsWith(wanted.full) || wanted.full.startsWith(file.full);
    return fileAgrees ? 1 : 0;
}

/** Finds the book already in the vault that matches best, or null if there isn't one. */
export function findExistingBook(app: App, book: BookIdentity): TFile | null {
    let best: TFile | null = null;
    let bestScore = 0;
    for (const file of app.vault.getMarkdownFiles()) {
        const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
        if (frontmatter?.['type'] !== 'book') continue;

        const score = matchBook(book, {
            title: toDisplayText(frontmatter['title']) || file.basename,
            author: toDisplayText(frontmatter['author']),
            isbn: toDisplayText(frontmatter['isbn']),
            id: toDisplayText(frontmatter['id'])
        }, file.basename);
        if (score > bestScore) {
            best = file;
            bestScore = score;
        }
    }
    return best;
}
