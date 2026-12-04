import anytypeProvider from "./anytype.js";
import evernoteProvider from "./evernote.js";
import filesProvider from "./files.js";
import keepProvider from "./keep.js";
import notionProvider from "./notion.js";
import obsidianProvider from "./obsidian.js";
import oneNoteProvider from "./onenote.js";
import samsungNotesProvider from "./samsung_notes.js";
import type { ImportProvider } from "./types.js";

/**
 * Registry of available import providers. Append new providers here; the import dialog renders the
 * picker (services in a grid, local file import grouped full-width beneath) and each provider's panel
 * automatically.
 */
export const importProviders: ImportProvider[] = [filesProvider, oneNoteProvider, notionProvider, keepProvider, evernoteProvider, anytypeProvider, obsidianProvider, samsungNotesProvider];

export type { ImportProvider, ImportProviderPanelProps } from "./types.js";
