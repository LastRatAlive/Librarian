import { App, requestUrl, TFile } from 'obsidian';
import { BookIdentity, matchBook, normalizeIsbn } from './BookMatch';
import { getBookTitle, toDisplayText } from './BookUtils';

export interface CoverMatch {
    file: TFile;
    title: string;
    author: string;
    url: string;
    /** How the cover was found. Titles are less certain than ISBNs. */
    source: 'note' | 'isbn' | 'title';
}

interface Book extends BookIdentity {
    file: TFile;
    isbn13: string;
}

interface WorkResult {
    title: string;
    author_name?: string[];
    cover_i?: number;
    isbn?: string[];
}

const BATCH_SIZE = 20;
/** Open Library asks for gentle use, so title searches are spaced out. */
const SEARCH_DELAY = 400;

const EMPTY_IMAGE = /!\[\]\(\s*\)/;

const coverUrl = (id: number) => `https://covers.openlibrary.org/b/id/${id}-L.jpg`;

/** The part of a note before its second heading, where the cover goes. Leaves out the frontmatter. */
function getIntro(content: string): { start: number, end: number } {
    const frontmatter = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
    const start = frontmatter?.[0].length ?? 0;
    const headings = Array.from(content.slice(start).matchAll(/^#{1,6}\s.*$/gm));
    return { start, end: headings[1] ? start + headings[1].index : content.length };
}

/** Books whose notes have no cover in their properties. */
export function getBooksWithoutCover(app: App): Book[] {
    const books: Book[] = [];
    for (const file of app.vault.getMarkdownFiles()) {
        const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
        if (frontmatter?.['type'] !== 'book') continue;
        if (toDisplayText(frontmatter['image']) || toDisplayText(frontmatter['cover'])) continue;

        const isbn13 = normalizeIsbn(toDisplayText(frontmatter['isbn'])) || normalizeIsbn(toDisplayText(frontmatter['isbn13']));
        books.push({
            file,
            title: getBookTitle(frontmatter, file.basename),
            author: toDisplayText(frontmatter['author']),
            id: '',
            isbn: isbn13,
            isbn13
        });
    }
    return books.sort((a, b) => a.title.localeCompare(b.title));
}

/** The covers of these exact editions, by ISBN. */
async function getEditionCovers(isbns: string[]): Promise<Map<string, string>> {
    const keys = isbns.map(isbn => `ISBN:${isbn}`).join(',');
    const response = await requestUrl({ url: `https://openlibrary.org/api/books?format=json&jscmd=data&bibkeys=${keys}` });
    const data = response.json as Record<string, { cover?: { large?: string } }>;
    const covers = new Map<string, string>();
    for (const isbn of isbns) {
        const url = data[`ISBN:${isbn}`]?.cover?.large;
        if (url) covers.set(isbn, url);
    }
    return covers;
}

/** Covers from any edition of the books with these ISBNs. */
async function getWorkCovers(isbns: string[]): Promise<Map<string, string>> {
    const query = encodeURIComponent(`isbn:(${isbns.join(' OR ')})`);
    const response = await requestUrl({ url: `https://openlibrary.org/search.json?q=${query}&limit=${isbns.length * 2}&fields=title,cover_i,isbn` });
    const { docs } = response.json as { docs: WorkResult[] };
    const covers = new Map<string, string>();
    for (const work of docs) {
        if (!work.cover_i) continue;
        const workIsbns = new Set((work.isbn ?? []).map(normalizeIsbn));
        for (const isbn of isbns) {
            if (workIsbns.has(isbn) && !covers.has(isbn)) covers.set(isbn, coverUrl(work.cover_i));
        }
    }
    return covers;
}

async function getCoverByTitle(book: Book): Promise<string> {
    // Subtitles and series in brackets vary a lot between sources, so search without them
    const shorten = (title: string) => title.replace(/\([^)]*\)/g, ' ').replace(/:.*$/, '').replace(/\s+/g, ' ').trim();
    const titles = new Set([shorten(book.title), shorten(book.file.basename)].filter(Boolean));

    for (const title of titles) {
        await new Promise(resolve => window.setTimeout(resolve, SEARCH_DELAY));
        const author = book.author ? `&author=${encodeURIComponent(book.author)}` : '';
        const response = await requestUrl({ url: `https://openlibrary.org/search.json?title=${encodeURIComponent(title)}${author}&limit=5&fields=title,author_name,cover_i` });
        const { docs } = response.json as { docs: WorkResult[] };
        const match = docs.find(work => work.cover_i && matchBook({
            // Open Library writes some series as "Star Wars - Tarkin"
            title: work.title.replace(/\s+-\s+/g, ': '),
            author: (work.author_name ?? []).join(', '),
            isbn: '',
            id: ''
        }, book, book.file.basename) > 0);
        if (match?.cover_i) return coverUrl(match.cover_i);
    }
    return '';
}

/**
 * Looks for covers, first in the notes themselves, then by ISBN, then by title. Results are added
 * to `found` as they come in, so nothing is lost if a later request fails.
 */
export async function findCovers(app: App, books: Book[], found: CoverMatch[], onProgress: (done: number) => void, isCancelled: () => boolean) {
    let remaining = books;
    const take = (covers: Map<string, string>, source: CoverMatch['source'], getKey: (book: Book) => string) => {
        remaining = remaining.filter(book => {
            const url = covers.get(getKey(book));
            if (url) found.push({ file: book.file, title: book.title, author: book.author, url, source });
            return !url;
        });
        onProgress(books.length - remaining.length);
    };

    const inNotes = new Map<string, string>();
    for (const book of remaining) {
        const content = await app.vault.cachedRead(book.file);
        const { start, end } = getIntro(content);
        const url = /!\[[^\]]*\]\((https?:\/\/[^\s)]+)/.exec(content.slice(start, end))?.[1];
        if (url) inNotes.set(book.file.path, url);
    }
    take(inNotes, 'note', book => book.file.path);

    for (const lookUp of [getEditionCovers, getWorkCovers]) {
        const isbns = Array.from(new Set(remaining.map(book => book.isbn13).filter(Boolean)));
        for (let i = 0; i < isbns.length; i += BATCH_SIZE) {
            if (isCancelled()) return;
            take(await lookUp(isbns.slice(i, i + BATCH_SIZE)), 'isbn', book => book.isbn13);
        }
    }

    let done = books.length - remaining.length;
    for (const book of remaining) {
        if (isCancelled()) return;
        const url = await getCoverByTitle(book);
        if (url) found.push({ file: book.file, title: book.title, author: book.author, url, source: 'title' });
        onProgress(++done);
    }
}

/**
 * Puts a cover in a note's text: in place of an empty image, or below the first heading if the
 * user's template has a cover there. Returns the text unchanged if there already is an image.
 */
export function addCoverToText(content: string, url: string, templateHasCover: boolean): string {
    const { start, end } = getIntro(content);
    const intro = content.slice(start, end);
    const image = `![](${url})`;

    let updated = intro;
    if (EMPTY_IMAGE.test(intro)) updated = intro.replace(EMPTY_IMAGE, () => image);
    else if (templateHasCover && !/!\[/.test(intro)) {
        updated = intro.replace(/^(#{1,6}\s[^\r\n]*)\s*/m, (_match, heading: string) => `${heading}\n\n${image}\n\n`);
    }
    return content.slice(0, start) + updated + content.slice(end);
}
