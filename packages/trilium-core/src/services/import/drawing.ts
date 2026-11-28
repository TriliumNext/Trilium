import type BNote from "../../becca/entities/bnote.js";
import { convertRnote, isRnoteFile, RNOTE_EXTENSION, saveRnoteImages, serializeRnote } from "./rnote.js";
import { convertXournal, getXournalExtension, saveXournalImages, serializeXournal } from "./xournal.js";

/** A document of a drawing application, converted to a handwriting note. */
export interface ConvertedDrawing {
    /** The path of the file without the extension of its format. */
    name: string;
    /** The content of the handwriting note, without its images, which `saveImages()` adds. */
    content: string;
    hasImages: boolean;
    /** How many elements of each kind the note cannot hold. */
    skipped: Record<string, number>;
    /** Saves the images as attachments of `note` and returns the content that refers to them. */
    saveImages(note: BNote, shrinkImages: boolean): string;
}

/**
 * Converts an RNote (`.rnote`) or Xournal++ (`.xopp`, `.xoj`) document to a handwriting note,
 * choosing the format by the extension of `path`. Returns `undefined` for another file, and for
 * one that cannot be read or that holds nothing a handwriting note can.
 */
export function convertDrawing(path: string, file: Uint8Array): ConvertedDrawing | undefined {
    if (isRnoteFile(path)) {
        const conversion = convertRnote(file);
        return conversion && {
            name: path.slice(0, -RNOTE_EXTENSION.length),
            content: serializeRnote(conversion),
            hasImages: conversion.images.length > 0,
            skipped: conversion.skipped,
            saveImages: (note, shrinkImages) => saveRnoteImages(note, conversion, shrinkImages)
        };
    }

    const xournalExtension = getXournalExtension(path);
    const conversion = xournalExtension ? convertXournal(file) : undefined;
    if (!xournalExtension || !conversion) return undefined;
    return {
        name: path.slice(0, -xournalExtension.length),
        content: serializeXournal(conversion),
        hasImages: conversion.images.length > 0,
        skipped: conversion.skipped,
        saveImages: (note, shrinkImages) => saveXournalImages(note, conversion, shrinkImages)
    };
}
