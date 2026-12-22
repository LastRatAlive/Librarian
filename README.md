# Librarian for Obsidian

Librarian is a comprehensive book-tracking and library management tool for Obsidian. It provides a local-first alternative to services like Goodreads by managing book metadata, reading progress, and personal libraries directly within your vault.

## Introduction

Librarian transforms Obsidian into a sophisticated reading journal. It automates the creation of book notes using the Open Library API, manages reading states through non-destructive frontmatter updates, and provides high-level data visualization for your reading habits.

![The book gallery, showing covers with star ratings](images/gallery.jpg)

## Key Features

### Adding Books
- **Open Library Search**: Find a book and add it with its title, author, ISBN, page count, and cover.
- **Manual Entry**: Enter the details yourself for books that aren't on Open Library.
- **Duplicate Check**: Get a warning when you add a book that is already in your vault, with the option to open the existing note.
- **Missing Covers**: Look up books without a cover on Open Library, and check the covers before your notes are changed.
- **Templates and Properties**: Choose what new book notes contain, including your own YAML properties.
- **Folder Organization**: Use placeholders like `{{author}}`, `{{year}}`, or `{{subject}}` in your default folder path to sort new books into subfolders.

### Tracking Your Reading
- **Reading Status**: Start, finish, or stop reading a book from the buttons at the top of its note, or from the command palette.
- **Reading History**: Start and end dates are saved for every read, including re-reads.
- **Star Ratings**: Rate books from one to five stars below the cover in a note, in the book gallery, or from the command palette.

### Browsing Your Library
- **Book Gallery**: See your whole library as a grid of covers, with search, status and shelf filters, and sorting.
- **Bookshelves**: Group books into your own shelves, such as "Reference" or "2024 Queue", and browse them in the sidebar.
- **Reading Stats**: See the pages and books you've read, your average rating, and how many books got each star. You can also look up a date range.
- **Reading Challenge**: Set a reading goal for each year and compare it with previous years.
- **Year in Books**: A card for any year with your books, pages, average rating, reading challenge, highlights, and every cover you finished. Save it as an image or take a screenshot to share it.

### Quotes
- **Quick Capture**: Save quotes with page numbers and tags.
- **Block References**: Each quote gets a block ID, so you can embed it in other notes.
- **Quote Lists**: Show quotes from your whole library with a code block.

### Goodreads
- **Import**: Bring in books, ratings, shelves, read dates, and reviews from a Goodreads library export.
- **Export**: Save your library as a file you can upload to Goodreads.

## Data Structure

Librarian relies on standardized YAML frontmatter. Below is an example of the data structure generated and managed by the plugin:

```yaml
---
type: book
title: "Foundation"
author: "Isaac Asimov"
isbn: "9780553293357"
pages: 244
image: "https://covers.openlibrary.org/b/id/10416358-L.jpg"
shelf: 
  - Classics
  - Sci-Fi
readCount: 1
currentlyReading: false
myRating: 5
dateRead: 2024-03-01
readHistory:
  - start: 2024-02-15
    end: 2024-03-01
---
```

## Usage Examples

### Moving From Goodreads

1. On the Goodreads website, open **My Books** and export your library from the import and export page. You may have to do this on a computer, not in the Goodreads app. Then copy the file to the device you use Obsidian on.
2. In Obsidian, run **Import from Goodreads** from the command palette and choose the file.
3. Check the list and select **Add**. Books you already have are left unticked, and existing notes aren't changed.
4. Goodreads exports don't include covers, so run **Find missing covers** afterwards. This can take a few minutes for a large library.

To go the other way, run **Export to Goodreads**. It saves a file in the top folder of your vault, which you can upload on the [Goodreads import page](https://www.goodreads.com/review/import). This may also have to be done on a computer. Goodreads may not find books without an ISBN, so the export lists them for you. If you already have books on Goodreads, export them from there first as a backup.

### The `librarian` Code Block

You can embed dynamic lists or quote aggregations into any note (e.g., your Daily Note) using the `librarian` code block.

**Query reading history for a specific date:**
````markdown
```librarian
date: 2024-03-05
hideHeader: false
```
````

**Aggregate quotes by tag:**
````markdown
```librarian
tag: philosophy
limit: 5
hideHeader: true
```
````

### Custom Templates

Librarian allows you to define a **Template file** in the settings. This template controls the body content below the automatically managed frontmatter.

#### Available Placeholders
- `{{title}}`: The book's title.
- `{{author}}`: The primary author.
- `{{pages}}`: Page count.
- `{{year}}`: Publication year.
- `{{cover}}`: URL of the cover image.
- `{{cover_image}}`: Formatted markdown image (e.g., `![](url)`).
- `{{isbn}}`: ISBN-10 or ISBN-13.
- `{{id}}`: Open Library work ID, or the Goodreads book ID for imported books.
- `{{dateAdded}}`: Date the book was added to your vault.
- `{{subject}}`: Primary subject/genre (also available for folder paths).
- `{{firstLetter}}`: First letter of the title (A-Z, useful for folder paths).

#### Template Example
Create a markdown file (e.g., `templates/book-template.md`) with the following content:

```markdown
# {{title}} - {{author}}

{{cover_image}}

## Summary
(Write your summary here...)

## Quotes
> [!quote]
> Add your favorite quotes here.

## Notes
- 
```

## Installation

### From Community Plugins
1. Open Obsidian **Settings** > **Community Plugins**.
2. Click **Browse** and search for "Librarian".
3. Click **Install**, then **Enable**.

### Manual Installation (Development)
1. Clone this repository into your vault's `.obsidian/plugins/` folder.
2. Install dependencies: `npm install`.
3. Build the plugin: `npm run build`.
4. Enable **Librarian** in the Obsidian Community Plugins settings.

## Technical Details

- **Language**: TypeScript
- **Network Disclosure**: This plugin connects to **Open Library** (`https://openlibrary.org/` and `https://covers.openlibrary.org/`) to search for books and load cover images. Searching sends the text you type. **Find missing covers** sends the ISBN, title, and author of books without a cover. Covers are loaded from the address saved in each note, which can be another site if you added it yourself. Nothing else from your vault is sent, and the Goodreads import and export only use files on your device.
- **Dependencies**: Obsidian API, Open Library API
- **License**: 0-BSD

---

## Support the Project

If you find Librarian helpful and want to support its development, you can sponsor the project on GitHub!

[Sponsor on GitHub](https://github.com/sponsors/LastRatAlive)

---
*Developed by LastRatAlive*
