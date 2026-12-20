import { App, Notice, TFile } from 'obsidian';
import LibrarianPlugin from './main';
import { DEFAULT_SETTINGS } from './settings';
import { toLocalDateString } from './BookUtils';
import { findExistingBook } from './BookMatch';
import { DuplicateBookModal } from './DuplicateBookModal';

export interface BookData {
    title: string;
    author: string;
    year: string;
    cover: string;
    isbn: string;
    pages: number;
    subject: string;
    id: string;
    dataSource: string;
    /** Reading details that come with an imported book. */
    imported?: ImportedDetails;
}

export interface ImportedDetails {
    series: string;
    dateAdded: string;
    dateRead: string;
    readCount: number;
    currentlyReading: boolean;
    readHistory: { start: string, end: string }[];
    rating: number;
    shelves: string[];
    /** Markdown added to the end of the note. */
    notes: string;
}

export function sanitizePathSegment(value: string): string {
    return value.replace(/[\\/:*?"<>|]/g, '').trim();
}

export function resolveFolderPath(template: string, vars: Record<string, string>): string {
    let resolved = template;
    for (const [key, value] of Object.entries(vars)) {
        const sanitized = sanitizePathSegment(value || 'Unknown');
        resolved = resolved.split(`{{${key}}}`).join(sanitized);
    }
    return resolved;
}

/** Adds a book, checking first whether it is already in the vault. */
export function addBook(app: App, plugin: LibrarianPlugin, book: BookData) {
    const add = () => void createBookNote(app, plugin, book);
    const existing = findExistingBook(app, book);
    if (existing) new DuplicateBookModal(app, existing, add).open();
    else add();
}

export async function createBookNote(app: App, plugin: LibrarianPlugin, book: BookData) {
    try {
        const file = await writeBookNote(app, plugin, book);
        void app.workspace.getLeaf(false).openFile(file);
        new Notice(`Added ${book.title} to your library`);
    } catch (error) {
        console.error("Error creating book note:", error);
        new Notice("Error creating book note. Does the target folder exist?");
    }
}

/** Creates the note for a book without opening it. Throws an error if it can't be created. */
export async function writeBookNote(app: App, plugin: LibrarianPlugin, book: BookData): Promise<TFile> {
    const { imported } = book;
    const dateAdded = imported?.dateAdded || toLocalDateString();
    // Leaves out characters that aren't allowed in file names or that break links, and very long names
    const safeTitle = book.title.replace(/[\\/:*?"<>|#^[\]]/g, '').slice(0, 150).trim() || 'Untitled';

    const enabledProps = plugin.settings.enabledProperties;
    let fmLines: string[] = ["---"];

    const addFM = (key: string, value: string | number | boolean) => {
        if (enabledProps[key]) {
            if (typeof value === 'string') {
                // JSON strings are valid YAML, with quotes and backslashes escaped
                fmLines.push(`${key}: ${JSON.stringify(value)}`);
            } else {
                fmLines.push(`${key}: ${value}`);
            }
        }
    };

    fmLines.push('type: book');
    addFM('title', book.title);
    addFM('englishTitle', book.title);
    addFM('year', book.year);
    addFM('dataSource', book.dataSource);
    addFM('id', book.id);
    addFM('author', book.author);
    fmLines.push(`pages: ${book.pages}`);
    addFM('image', book.cover);
    addFM('isbn', book.isbn);
    addFM('tags', '');
    addFM('dateAdded', dateAdded);
    fmLines.push(`readCount: ${imported?.readCount ?? 0}`);
    fmLines.push(`currentlyReading: ${imported?.currentlyReading ?? false}`);
    // Keep a rating from an import even if new books don't get the property
    if (imported?.rating) fmLines.push(`myRating: ${imported.rating}`);
    else addFM('myRating', 0);
    addFM('subject', book.subject);

    if (imported) {
        // Skip anything the user adds to every book themselves, since a repeated property breaks the note
        const addExtra = (key: string, value: unknown) => {
            if (!new RegExp(`^${key}\\s*:`, 'm').test(plugin.settings.additionalProperties)) {
                fmLines.push(`${key}: ${JSON.stringify(value)}`);
            }
        };
        if (imported.series) addExtra('series', imported.series);
        if (imported.dateRead) addExtra('dateRead', imported.dateRead);
        if (imported.readHistory.length > 0) addExtra('readHistory', imported.readHistory);
        if (imported.shelves.length > 0) addExtra('shelf', imported.shelves);
    }

    if (plugin.settings.additionalProperties && plugin.settings.additionalProperties.trim()) {
        fmLines.push(plugin.settings.additionalProperties.trim());
    }
    fmLines.push("---");
    const generatedFM = fmLines.join("\n");

    let body = plugin.settings.bookTemplate || DEFAULT_SETTINGS.bookTemplate;

    if (plugin.settings.templatePath) {
        const templateFile = app.vault.getAbstractFileByPath(plugin.settings.templatePath);
        if (templateFile instanceof TFile) {
            body = await app.vault.read(templateFile);
        } else {
            new Notice(`Template file not found at: ${plugin.settings.templatePath}. Using fallback template.`);
        }
    }

    const placeholders: { [key: string]: string } = {
        '{{title}}': book.title,
        '{{author}}': book.author,
        '{{pages}}': book.pages.toString(),
        '{{year}}': book.year,
        '{{cover}}': book.cover,
        '{{cover_image}}': book.cover ? `![](${book.cover})` : '',
        '{{isbn}}': book.isbn,
        '{{id}}': book.id,
        '{{dateAdded}}': dateAdded,
        '{{subject}}': book.subject,
        '{{firstLetter}}': book.title.charAt(0).toUpperCase()
    };

    for (const [key, value] of Object.entries(placeholders)) {
        body = body.split(key).join(value);
    }

    if (imported?.notes) body = `${body.trimEnd()}\n\n${imported.notes}\n`;

    const finalContent = `${generatedFM}\n${body}`;

    const pathTemplate = plugin.settings.defaultBookFolder || '';
    const pathVars: Record<string, string> = {
        author: book.author,
        year: book.year,
        title: book.title,
        firstLetter: book.title.charAt(0).toUpperCase(),
        subject: book.subject,
    };
    let folderPath = resolveFolderPath(pathTemplate, pathVars);
    folderPath = folderPath.replace(/^\/+|\/+$/g, '');

    let fileName = `${safeTitle}.md`;
    let fullPath = folderPath === '' ? fileName : `${folderPath}/${fileName}`;

    let i = 1;
    while (app.vault.getAbstractFileByPath(fullPath)) {
        fileName = `${safeTitle} (${i}).md`;
        fullPath = folderPath === '' ? fileName : `${folderPath}/${fileName}`;
        i++;
    }

    if (folderPath !== '') {
        const folders = folderPath.split('/');
        let currentPath = '';

        for (const folder of folders) {
            currentPath = currentPath === '' ? folder : `${currentPath}/${folder}`;
            const folderExists = app.vault.getAbstractFileByPath(currentPath);
            if (!folderExists) {
                await app.vault.createFolder(currentPath);
            }
        }
    }

    return app.vault.create(fullPath, finalContent);
}
