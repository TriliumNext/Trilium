import { _setModelData as setModelData, ClassicEditor, Essentials, Paragraph, Undo } from "ckeditor5";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import ContentEmbed from "./content_embed/content_embed.js";
import EmbedHistory from "./content_embed/embed_history.js";
import ScrollOnUndoRedoPlugin from "./scroll_on_undo_redo.js";

describe("ScrollOnUndoRedoPlugin", () => {
    let editor: ClassicEditor;

    beforeEach(async () => {
        // Create the editor with real timers so CKEditor's internal rAF/timeout usage works.
        editor = await createTestEditor([Essentials, Paragraph, Undo, ScrollOnUndoRedoPlugin]);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("loads the plugin", () => {
        expect(editor.plugins.get(ScrollOnUndoRedoPlugin)).toBeInstanceOf(ScrollOnUndoRedoPlugin);
    });

    it("calls scrollToTheSelection via requestAnimationFrame after undo", () => {
        // Switch to fake timers AFTER the editor is fully initialised.
        vi.useFakeTimers();

        const scrollSpy = vi.spyOn(editor.editing.view, "scrollToTheSelection");

        // Make a change so there is something to undo.
        setModelData(editor.model, "<paragraph>hello[]</paragraph>");
        editor.model.change((writer) => {
            const pos = editor.model.document.selection.getFirstPosition();
            if (pos) {
                writer.insertText(" world", pos);
            }
        });

        editor.execute("undo");

        // scrollToTheSelection should NOT be called synchronously — it is scheduled via rAF.
        expect(scrollSpy).not.toHaveBeenCalled();

        vi.runAllTimers();

        expect(scrollSpy).toHaveBeenCalledTimes(1);
    });

    it("calls scrollToTheSelection via requestAnimationFrame after redo", async () => {
        // Make a change, undo it (with real timers), then switch to fake timers for redo.
        setModelData(editor.model, "<paragraph>hello[]</paragraph>");
        editor.model.change((writer) => {
            const pos = editor.model.document.selection.getFirstPosition();
            if (pos) {
                writer.insertText(" world", pos);
            }
        });

        editor.execute("undo");

        // Let the undo rAF fire with real timers.
        await new Promise((resolve) => requestAnimationFrame(resolve));

        // Now switch to fake timers for the redo assertion.
        vi.useFakeTimers();
        const scrollSpy = vi.spyOn(editor.editing.view, "scrollToTheSelection");

        editor.execute("redo");

        expect(scrollSpy).not.toHaveBeenCalled();

        vi.runAllTimers();

        expect(scrollSpy).toHaveBeenCalledTimes(1);
    });

    it("calls scrollToTheSelection for each undo in a sequence", () => {
        vi.useFakeTimers();

        const scrollSpy = vi.spyOn(editor.editing.view, "scrollToTheSelection");

        setModelData(editor.model, "<paragraph>[]</paragraph>");
        editor.model.change((writer) => {
            const pos = editor.model.document.selection.getFirstPosition();
            if (pos) {
                writer.insertText("a", pos);
            }
        });
        editor.model.change((writer) => {
            const pos = editor.model.document.selection.getFirstPosition();
            if (pos) {
                writer.insertText("b", pos);
            }
        });

        editor.execute("undo");
        editor.execute("undo");

        vi.runAllTimers();

        expect(scrollSpy).toHaveBeenCalledTimes(2);
    });

    it("skips the scroll when the editor is destroyed before the frame runs", async () => {
        vi.useFakeTimers();

        const scrollSpy = vi.spyOn(editor.editing.view, "scrollToTheSelection");

        setModelData(editor.model, "<paragraph>hello[]</paragraph>");
        editor.model.change((writer) => {
            const pos = editor.model.document.selection.getFirstPosition();
            if (pos) {
                writer.insertText(" world", pos);
            }
        });
        editor.execute("undo");
        await editor.destroy();

        expect(() => vi.runAllTimers()).not.toThrow();
        expect(scrollSpy).not.toHaveBeenCalled();
    });
});

describe("ScrollOnUndoRedoPlugin with an embed taller than the view", () => {
    let editor: ClassicEditor;
    let field: HTMLTextAreaElement;
    let scroller: HTMLElement;

    beforeEach(async () => {
        field = document.createElement("textarea");
        // Far from both ends of the embed.
        field.style.cssText = "display: block; margin: 900px 0";
        editor = await createTestEditor(
            [ Essentials, Paragraph, ContentEmbed, ScrollOnUndoRedoPlugin ],
            { contentEmbed: { loadNote: (_noteId, wrapper) => wrapper.append(field) } }
        );
        setModelData(editor.model, "<paragraph>[]a</paragraph>"
            + "<contentEmbed boxSize=\"full\" noteId=\"n1\"></contentEmbed>");

        scroller = document.createElement("div");
        scroller.style.cssText = "height: 200px; overflow: auto";
        document.body.append(scroller);
        scroller.append(editor.ui.element as HTMLElement);
        field.focus();
        editor.plugins.get(EmbedHistory).push({ undo: () => true, redo: () => true });
        scroller.scrollTop = 850;
    });

    afterEach(() => scroller.remove());

    /** Runs `command`, and returns how far the scroller is scrolled after the next frame. */
    async function scrollAfter(command: "undo" | "redo") {
        editor.execute(command);
        await new Promise(requestAnimationFrame);
        return scroller.scrollTop;
    }

    it("leaves the scroll to the content of the selected embed that has the focus", async () => {
        expect(await scrollAfter("undo")).toBe(850);
        expect(await scrollAfter("redo")).toBe(850);
    });

    it("scrolls to the selected embed while the focus is elsewhere", async () => {
        field.blur();
        expect(await scrollAfter("undo")).toBeLessThan(200);
    });
});
