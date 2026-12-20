import { normalizeIsbn } from './BookMatch';
import { getCompletedReadCount, getRating, toDisplayText } from './BookUtils';

/** The columns of Goodreads' own library export, in the same order. */
const COLUMNS = [
    'Book Id', 'Title', 'Author', 'Author l-f', 'Additional Authors', 'ISBN', 'ISBN13', 'My Rating', 'Publisher', 'Binding',
    'Number of Pages', 'Year Published', 'Original Publication Year', 'Date Read', 'Date Added', 'Bookshelves',
    'Bookshelves with positions', 'Exclusive Shelf', 'My Review', 'Spoiler', 'Private Notes', 'Read Count', 'Owned Copies'
] as const;

export type GoodreadsRow = Partial<Record<typeof COLUMNS[number], string>>;

const STATUS_SHELVES = ['read', 'currently-reading', 'to-read'];

function toCsvValue(value: string): string {
    return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toGoodreadsCsv(rows: GoodreadsRow[]): string {
    const lines = rows.map(row => COLUMNS.map(column => toCsvValue(row[column] ?? '')).join(','));
    return [COLUMNS.join(','), ...lines].join('\n') + '\n';
}

/** Goodreads writes dates as 2026/02/15. Returns '' for anything that isn't a full date. */
function toGoodreadsDate(value: unknown): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(toDisplayText(value));
    return match ? match.slice(1).join('/') : '';
}

/** The last date the book was finished. Unlike the stats, this doesn't fall back to the date it was added. */
function getFinishedDate(frontmatter: Record<string, unknown>): string {
    const history = frontmatter['readHistory'];
    const ends = (Array.isArray(history) ? history as ({ end?: unknown } | null)[] : [])
        .map(session => toGoodreadsDate(session?.end))
        .filter(Boolean)
        .sort();
    return ends[ends.length - 1] ?? toGoodreadsDate(frontmatter['dateRead']);
}

function wasAbandoned(frontmatter: Record<string, unknown>): boolean {
    const history = frontmatter['readHistory'];
    if (!Array.isArray(history)) return false;
    return (history as ({ end?: unknown } | null)[])[history.length - 1]?.end === 'DNF';
}

/** Some notes only have the series as their title, as in "Star Wars" for "Dark Disciple (Star Wars)". */
function getTitle(frontmatter: Record<string, unknown>, fileName: string): string {
    const title = toDisplayText(frontmatter['title']) || fileName;
    const parts = /^(.+?)\s*\(([^()]*)\)$/.exec(fileName);
    const name = parts?.[1] ?? '';
    const series = parts?.[2] ?? '';
    const isSeriesName = series.toLowerCase().startsWith(title.toLowerCase()) && !name.toLowerCase().includes(title.toLowerCase());
    return isSeriesName ? name : title;
}

/** The text under a "Review" heading, up to the next heading of the same level or higher. */
export function getReview(content: string): string {
    const lines = content.split(/\r?\n/);
    const start = lines.findIndex(line => /^#{1,6}\s+(my\s+)?review\s*$/i.test(line));
    if (start === -1) return '';
    const level = /^#+/.exec(lines[start] ?? '')?.[0].length ?? 1;
    const rest = lines.slice(start + 1);
    const end = rest.findIndex(line => (/^(#{1,6})\s/.exec(line)?.[1]?.length ?? 7) <= level);
    return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

/** Turns a book note into a row of a Goodreads library export. */
export function toGoodreadsRow(frontmatter: Record<string, unknown>, fileName: string, review = ''): GoodreadsRow {
    const authors = toDisplayText(frontmatter['author'])
        // Keeps "Martin Luther King, Jr." as one person
        .split(/[,;](?!\s*(?:jr|sr|[iv]+)\b)/i)
        .map(name => name.trim())
        .filter(Boolean);
    const author = authors[0] ?? '';
    const names = author.replace(/,?\s+(?:jr|sr)\.?$/i, '').split(/\s+/);
    const lastName = names.pop() ?? '';

    const isbn = [frontmatter['isbn'], frontmatter['isbn13']]
        .map(value => toDisplayText(value).replace(/[^0-9xX]/g, '').toUpperCase());
    const isbn10 = isbn.find(value => value.length === 10) ?? '';
    const isbn13 = isbn.find(value => value.length === 13) ?? normalizeIsbn(isbn10);

    const isReading = frontmatter['currentlyReading'] === true || frontmatter['currentlyReading'] === 'true';
    const completed = getCompletedReadCount(frontmatter);
    const status = isReading ? 'currently-reading' : completed > 0 ? 'read' : 'to-read';

    const shelfValue = frontmatter['shelf'];
    const shelves = (Array.isArray(shelfValue) ? shelfValue as unknown[] : [shelfValue])
        .map(shelf => toDisplayText(shelf).toLowerCase().replace(/[\s,]+/g, '-'))
        .filter(shelf => shelf && !STATUS_SHELVES.includes(shelf));
    if (status === 'to-read' && wasAbandoned(frontmatter)) shelves.push('did-not-finish');
    if (status !== 'read') shelves.push(status);

    const series = toDisplayText(frontmatter['series']);
    const title = getTitle(frontmatter, fileName);
    const year = /\d{4}/.exec(toDisplayText(frontmatter['year']))?.[0] ?? '';
    const bookId = toDisplayText(frontmatter['dataSource'] === 'Goodreads' ? frontmatter['id'] : frontmatter['goodreadsId']);
    const pages = parseInt(toDisplayText(frontmatter['pages'])) || 0;

    return {
        'Book Id': /^\d+$/.test(bookId) ? bookId : '',
        'Title': series ? `${title} (${series})` : title,
        'Author': author,
        'Author l-f': names.length > 0 ? `${lastName}, ${names.join(' ')}` : author,
        'Additional Authors': authors.slice(1).join(', '),
        // Written the way Goodreads does, so spreadsheets keep the leading zero
        'ISBN': `="${isbn10}"`,
        'ISBN13': `="${isbn13}"`,
        'My Rating': Math.round(getRating(frontmatter)).toString(),
        'Number of Pages': pages > 0 ? pages.toString() : '',
        'Year Published': year,
        'Original Publication Year': year,
        'Date Read': completed > 0 ? getFinishedDate(frontmatter) : '',
        'Date Added': toGoodreadsDate(frontmatter['dateAdded']),
        'Bookshelves': Array.from(new Set(shelves)).join(', '),
        'Exclusive Shelf': status,
        'My Review': review.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br/>'),
        'Read Count': Math.max(completed, isReading ? parseInt(toDisplayText(frontmatter['readCount'])) || 1 : 0).toString(),
        'Owned Copies': '0'
    };
}

export function hasIsbn(row: GoodreadsRow): boolean {
    return /\d/.test(`${row['ISBN'] ?? ''}${row['ISBN13'] ?? ''}`);
}
