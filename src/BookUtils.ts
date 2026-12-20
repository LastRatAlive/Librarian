import { App, TFile } from 'obsidian';

interface ReadSession {
    start: string;
    end: string;
}

/** Formats a date as YYYY-MM-DD in the user's own time zone (toISOString would use UTC). */
export function toLocalDateString(date: Date = new Date()): string {
    const year = date.getFullYear().toString().padStart(4, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Number of times a book has been read to the end. readCount goes up when a read
 * is started, so a read that is still in progress has to be taken off again.
 */
export function getCompletedReadCount(frontmatter: Record<string, unknown>): number {
    const readCount = parseInt((frontmatter['readCount'] as string | number | undefined)?.toString() ?? '0') || 0;
    const isReading = frontmatter['currentlyReading'] === true || frontmatter['currentlyReading'] === 'true';
    if (!isReading) return readCount;

    const history = frontmatter['readHistory'];
    const sessions = Array.isArray(history) ? history as ReadSession[] : [];
    const lastSession = sessions[sessions.length - 1];
    const inProgress = lastSession !== undefined && !lastSession?.end;
    return inProgress ? Math.max(0, readCount - 1) : readCount;
}

/** Turns a frontmatter value into plain text, e.g. "[[Authors/Frank Herbert|Frank Herbert]]" into "Frank Herbert". */
export function toDisplayText(value: unknown): string {
    if (Array.isArray(value)) return value.map(toDisplayText).filter(Boolean).join(', ');
    if (typeof value === 'number') return value.toString();
    if (typeof value !== 'string') return '';
    return value
        .replace(/\[\[([^\]]+)\]\]/g, (_match, link: string) => link.split('|').pop()?.split('/').pop() ?? link)
        .trim();
}

/** Some notes only have the series as their title, as in "Star Wars" for "Dark Disciple (Star Wars)". */
export function getBookTitle(frontmatter: Record<string, unknown>, fileName: string): string {
    const title = toDisplayText(frontmatter['title']) || fileName;
    const parts = /^(.+?)\s*\(([^()]*)\)$/.exec(fileName);
    const name = parts?.[1] ?? '';
    const series = parts?.[2] ?? '';
    const isSeriesName = series.toLowerCase().startsWith(title.toLowerCase()) && !name.toLowerCase().includes(title.toLowerCase());
    return isSeriesName ? name : title;
}

export const MAX_RATING = 5;

/** The user's rating, or 0 if the book isn't rated. */
export function getRating(frontmatter: Record<string, unknown> | undefined): number {
    const rating = Number(frontmatter?.['myRating']);
    return isNaN(rating) ? 0 : Math.min(MAX_RATING, Math.max(0, rating));
}

/** Date a book was last finished, falling back to dateRead and then dateAdded. Empty if there is none. */
export function getLatestReadDate(frontmatter: Record<string, unknown> | undefined): string {
    if (!frontmatter) return '';

    let latestDate = '';
    const history = frontmatter['readHistory'];
    if (Array.isArray(history)) {
        for (const session of history as ReadSession[]) {
            if (session?.end && session.end !== 'DNF' && session.end > latestDate) {
                latestDate = session.end;
            }
        }
    }
    if (latestDate) return latestDate;

    const fallback = frontmatter['dateRead'] || frontmatter['dateAdded'];
    return typeof fallback === 'string' ? fallback : '';
}

export function getBooksActiveOnDate(app: App, dateString: string): TFile[] {
    const selectedDate = new Date(dateString);
    if (isNaN(selectedDate.getTime())) {
        return [];
    }

    const allFiles = app.vault.getMarkdownFiles();
    const matches: TFile[] = [];

    for (const file of allFiles) {
        const cache = app.metadataCache.getFileCache(file);
        const history = cache?.frontmatter?.['readHistory'] as ReadSession[] | undefined;

        if (Array.isArray(history)) {
            for (const session of history) {
                const start = session.start ? new Date(session.start) : null;
                const end = (session.end && session.end !== 'DNF' && session.end !== '') ? new Date(session.end) : null;

                if (start && start <= selectedDate) {
                    if (!session.end || session.end === '') {
                        matches.push(file);
                        break;
                    } else if (end && end >= selectedDate) {
                        matches.push(file);
                        break;
                    }
                }
            }
        }
    }

    return matches;
}
