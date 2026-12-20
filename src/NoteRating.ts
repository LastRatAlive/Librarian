import { App, MarkdownFileInfo, MarkdownPostProcessorContext, MarkdownRenderChild, TFile, editorInfoField, editorLivePreviewField } from 'obsidian';
import { EditorState, Extension, StateField } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import LibrarianPlugin from './main';
import { getCompletedReadCount, getRating } from './BookUtils';
import { createStars, saveRating } from './RatingStars';

const IMAGE_LINE = /^\s*!(\[[^\]]*\]\(.+\)|\[\[[^\]]+\]\])\s*$/;
const HEADING_LINE = /^#{1,6}\s/;
const BOOK_TYPE_LINE = /^type:\s*["']?book["']?\s*$/;

/**
 * Finds the line the rating goes below: the cover image if there is one near the top of the
 * note, otherwise the first heading. Lines count from 0. Returns -1 if the note isn't a book.
 */
export function findRatingLine(lineCount: number, getLine: (index: number) => string): number {
    if (lineCount === 0 || getLine(0).trimEnd() !== '---') return -1;

    let index = 1;
    let isBook = false;
    while (index < lineCount && getLine(index).trimEnd() !== '---') {
        if (BOOK_TYPE_LINE.test(getLine(index))) isBook = true;
        index++;
    }
    if (!isBook) return -1;

    let firstHeading = -1;
    for (index++; index < lineCount; index++) {
        const line = getLine(index);
        if (IMAGE_LINE.test(line)) return index;
        if (HEADING_LINE.test(line)) {
            // An image after the second heading is part of the notes, not the cover
            if (firstHeading !== -1) break;
            firstHeading = index;
        }
    }
    return firstHeading;
}

/** The row of stars in a note. Redraws itself when the book's properties change. */
class NoteRating extends MarkdownRenderChild {
    constructor(
        containerEl: HTMLElement,
        private app: App,
        private getFile: () => TFile | null,
        private onResize?: () => void
    ) {
        super(containerEl);
    }

    onload() {
        this.render();
        this.registerEvent(this.app.metadataCache.on('changed', (file) => {
            if (file === this.getFile()) this.render();
        }));
        this.registerEvent(this.app.workspace.on('file-open', () => this.render()));
    }

    private render() {
        this.containerEl.empty();
        const file = this.getFile();
        const frontmatter = file ? this.app.metadataCache.getFileCache(file)?.frontmatter : undefined;
        const rating = getRating(frontmatter);

        // Rating only makes sense once a book has been read
        if (file && frontmatter && (rating > 0 || getCompletedReadCount(frontmatter) > 0)) {
            const current = Math.round(rating);
            createStars(this.containerEl, current, (picked) => {
                // Picking the current rating again removes it
                void saveRating(this.app, file, picked === current ? 0 : picked);
            });
        }
        this.onResize?.();
    }
}

/** Reading view */
function addRatingToSection(plugin: LibrarianPlugin, el: HTMLElement, ctx: MarkdownPostProcessorContext) {
    if (!plugin.settings.showNoteRating) return;
    const section = ctx.getSectionInfo(el);
    if (!section) return;

    const lines = section.text.split('\n');
    const line = findRatingLine(lines.length, i => lines[i] ?? '');
    if (line === -1 || line < section.lineStart || line > section.lineEnd) return;

    const { app } = plugin;
    ctx.addChild(new NoteRating(el.createDiv({ cls: 'librarian-note-rating' }), app, () => app.vault.getFileByPath(ctx.sourcePath)));
}

// The editor can hand a widget's element over to an equal widget, so look children up by element
const ratingChildren = new WeakMap<HTMLElement, NoteRating>();

/** Live preview */
class RatingWidget extends WidgetType {
    constructor(private app: App, private info: MarkdownFileInfo) {
        super();
    }

    eq(other: RatingWidget): boolean {
        return other.info === this.info;
    }

    toDOM(view: EditorView): HTMLElement {
        const el = document.createDocumentFragment().createDiv({ cls: 'librarian-note-rating' });
        const child = new NoteRating(el, this.app, () => this.info.file, () => view.requestMeasure());
        child.load();
        ratingChildren.set(el, child);
        return el;
    }

    destroy(dom: HTMLElement) {
        ratingChildren.get(dom)?.unload();
        ratingChildren.delete(dom);
    }

    ignoreEvent(): boolean {
        return true;
    }
}

function createRatingExtension(plugin: LibrarianPlugin): Extension {
    const build = (state: EditorState): DecorationSet => {
        const info = state.field(editorInfoField, false);
        if (!plugin.settings.showNoteRating || !info || !state.field(editorLivePreviewField, false)) return Decoration.none;

        const line = findRatingLine(state.doc.lines, i => state.doc.line(i + 1).text);
        if (line === -1) return Decoration.none;

        const widget = Decoration.widget({ widget: new RatingWidget(plugin.app, info), block: true, side: 1 });
        return Decoration.set([widget.range(state.doc.line(line + 1).to)]);
    };

    return StateField.define<DecorationSet>({
        create: build,
        update(decorations, transaction) {
            const modeChanged = transaction.startState.field(editorLivePreviewField, false) !== transaction.state.field(editorLivePreviewField, false);
            return transaction.docChanged || modeChanged || transaction.reconfigured ? build(transaction.state) : decorations;
        },
        provide: field => EditorView.decorations.from(field)
    });
}

/** Shows the book's star rating below the cover in both reading view and live preview. */
export function registerNoteRating(plugin: LibrarianPlugin) {
    plugin.registerMarkdownPostProcessor((el, ctx) => addRatingToSection(plugin, el, ctx));
    plugin.registerEditorExtension(createRatingExtension(plugin));
}
