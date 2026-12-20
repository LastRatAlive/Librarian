import { BookData } from './BookCreator';

/** Splits CSV text into rows. Handles quoted values that contain commas, quotes and line breaks. */
export function parseCsv(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let value = '';
    let quoted = false;

    const endRow = () => {
        row.push(value);
        if (row.some(cell => cell !== '')) rows.push(row);
        row = [];
        value = '';
    };

    const input = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < input.length; i++) {
        const char = input.charAt(i);
        if (quoted) {
            if (char !== '"') value += char;
            else if (input[i + 1] === '"') {
                value += '"';
                i++;
            } else quoted = false;
        } else if (char === '"' && value === '') quoted = true;
        else if (char === ',') {
            row.push(value);
            value = '';
        } else if (char === '\n') endRow();
        else if (char !== '\r') value += char;
    }
    endRow();
    return rows;
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Goodreads writes ISBNs as ="0123456789" so spreadsheets keep the leading zero. */
const cleanIsbn = (text: string) => text.replace(/[^0-9xX]/g, '');

/** Goodreads dates look like 2026/02/15. Returns '' for anything else. */
function cleanDate(text: string): string {
    const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(text.trim());
    if (!match) return '';
    return [match[1] ?? '', (match[2] ?? '').padStart(2, '0'), (match[3] ?? '').padStart(2, '0')].join('-');
}

/** Reviews contain simple HTML. */
function cleanReview(html: string): string {
    return html
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/?[a-z][^>]*>/gi, '')
        .replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
        .trim();
}

/** Reads a Goodreads library export. Throws an error the user can act on if it isn't one. */
export function parseGoodreadsExport(text: string): BookData[] {
    const [header, ...rows] = parseCsv(text);
    const columns = new Map((header ?? []).map((name, i) => [name.trim(), i]));
    if (!['Title', 'Author', 'Exclusive Shelf'].every(name => columns.has(name))) {
        throw new Error('This doesn\'t look like a Goodreads library export.');
    }

    const books: BookData[] = [];
    for (const row of rows) {
        const get = (name: string) => row[columns.get(name) ?? -1]?.trim() ?? '';

        // "The Hero of Ages (Mistborn, #3)" is the title followed by the series
        const fullTitle = collapse(get('Title'));
        const series = /^(.+?)\s*\(([^()]*#[^()]*)\)$/.exec(fullTitle);
        const title = series?.[1] ?? fullTitle;
        if (!title) continue;

        const status = get('Exclusive Shelf');
        const reading = status === 'currently-reading';
        const count = parseInt(get('Read Count')) || 0;
        const dateRead = cleanDate(get('Date Read'));
        const isRead = status === 'read';

        const history: { start: string, end: string }[] = [];
        if (dateRead) history.push({ start: '', end: dateRead });
        // Goodreads counts a read when it starts, like this plugin, so leave that read open
        if (reading) history.push({ start: '', end: '' });

        const shelves = [status, ...get('Bookshelves').split(',')].map(collapse)
            .filter(shelf => shelf && shelf !== 'read' && shelf !== 'currently-reading');

        const notes: string[] = [];
        const review = cleanReview(get('My Review'));
        if (review) notes.push(`## Review\n${review}`);
        const privateNotes = cleanReview(get('Private Notes'));
        if (privateNotes) notes.push(`## Private notes\n${privateNotes}`);

        books.push({
            title,
            author: collapse(get('Author')),
            year: get('Original Publication Year') || get('Year Published'),
            cover: '',
            isbn: cleanIsbn(get('ISBN')) || cleanIsbn(get('ISBN13')),
            pages: parseInt(get('Number of Pages')) || 0,
            subject: '',
            id: get('Book Id'),
            dataSource: 'Goodreads',
            imported: {
                series: series?.[2]?.trim() ?? '',
                dateAdded: cleanDate(get('Date Added')),
                dateRead,
                readCount: isRead || reading ? Math.max(1, count) : count,
                currentlyReading: reading,
                readHistory: history,
                rating: Math.min(5, Math.max(0, Math.round(Number(get('My Rating')) || 0))),
                shelves: Array.from(new Set(shelves)),
                notes: notes.join('\n\n')
            }
        });
    }
    return books;
}
