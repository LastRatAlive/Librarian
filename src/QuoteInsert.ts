/** A change to make to a note: replace the text from start to end (offsets) with text. */
export interface TextChange {
    start: number;
    end: number;
    text: string;
}

const PLACEHOLDER = /^>\s*\(?add quotes here\.*\)?\s*$/i;

/**
 * Builds the quote as its own block quote. Every line starts with ">", and the
 * block ID goes on the last line, where Obsidian looks for it.
 */
export function formatQuote(quote: string, tags: string, reference: string, blockId: string): string {
    const lines = quote.trim().split(/\r?\n/).map(line => line.trim());
    const first = lines[0] ?? '';
    lines[0] = `"${first}`;
    lines[lines.length - 1] = `${lines[lines.length - 1] ?? ''}"`;
    if (reference.trim()) lines.push(`— ${reference.trim()}`);
    const tagText = tags.trim() ? ` ${tags.trim()}` : '';
    lines[lines.length - 1] = `${lines[lines.length - 1] ?? ''}${tagText} ^${blockId}`;
    return lines.map(line => (line ? `> ${line}` : '>')).join('\n');
}

/**
 * Where to put a new quote: at the top of the Quotes section, with blank lines
 * around it so it never runs into the heading, the next quote, or the next section.
 * The "Add quotes here." placeholder is removed. With no Quotes section, one is
 * added before Notes, or at the end of the note.
 */
export function insertQuote(content: string, quoteBlock: string): TextChange {
    const lines = content.split('\n');
    const headingIndex = lines.findIndex(line => /^#{1,6}[ \t]+(?:\S+[ \t]+)?quotes[ \t]*$/i.test(line.trim()));

    if (headingIndex === -1) {
        const section = `## Quotes\n\n${quoteBlock}\n\n`;
        const notesIndex = lines.findIndex(line => /^#{1,6}[ \t]+notes[ \t]*$/i.test(line.trim()));
        if (notesIndex !== -1) {
            const start = offsetOfLine(lines, notesIndex);
            return { start, end: start, text: section };
        }
        const trimmed = content.replace(/\s+$/, '');
        return { start: trimmed.length, end: content.length, text: `${trimmed ? '\n\n' : ''}${section.trimEnd()}\n` };
    }

    // The section runs to the next heading of the same level or higher
    const level = /^#+/.exec(lines[headingIndex]?.trim() ?? '')?.[0].length ?? 2;
    let endIndex = lines.length;
    for (let i = headingIndex + 1; i < lines.length; i++) {
        const match = /^(#{1,6})[ \t]/.exec(lines[i] ?? '');
        if (match && (match[1]?.length ?? 0) <= level) {
            endIndex = i;
            break;
        }
    }

    const body = lines.slice(headingIndex + 1, endIndex).filter(line => !PLACEHOLDER.test(line.trim()));
    while (body.length && !body[0]?.trim()) body.shift();
    while (body.length && !body[body.length - 1]?.trim()) body.pop();

    const parts = [quoteBlock, ...(body.length ? [body.join('\n')] : [])];
    const hasNext = endIndex < lines.length;
    const text = `\n${parts.join('\n\n')}\n${hasNext ? '\n' : ''}`;

    // Replace everything from the end of the heading line to the start of the next section
    const start = offsetOfLine(lines, headingIndex) + (lines[headingIndex]?.length ?? 0) + 1;
    const end = hasNext ? offsetOfLine(lines, endIndex) : content.length;
    return start > content.length
        ? { start: content.length, end: content.length, text: `\n${text}` }
        : { start, end, text };
}

function offsetOfLine(lines: string[], index: number): number {
    let offset = 0;
    for (let i = 0; i < index; i++) offset += (lines[i]?.length ?? 0) + 1;
    return offset;
}
