import {
    ButtonView, Essentials, Image, ImageBlock, ImageCaption, ImageInline, Paragraph,
    _getModelData as getModelData, _setModelData as setModelData, type ClassicEditor
} from "ckeditor5";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import HandwritingDrawing, { type EditedHandwriting } from "./handwriting_drawing.js";

const OLD = "api/attachments/old/image/handwriting-drawing.svg";
const NEW = "api/attachments/new/image/handwriting-drawing.svg";

describe("HandwritingDrawing", () => {
    let editor: ClassicEditor;
    let edit: ReturnType<typeof vi.fn<(src: string | null) => Promise<EditedHandwriting>>>;
    const getData = () => getModelData(editor.model, { withoutSelection: true });
    const getEditButtons = () =>
        [ ...editor.editing.view.getDomRoot()?.querySelectorAll<HTMLElement>(".tn-edit-handwriting") ?? [] ];

    beforeEach(async () => {
        edit = vi.fn(async (): Promise<EditedHandwriting> => NEW);
        editor = await createTestEditor([
            Essentials, Paragraph, Image, ImageBlock, ImageInline, ImageCaption, HandwritingDrawing
        ], { handwritingDrawing: { edit }, image: { insert: { type: "auto" } } });
    });

    it("puts the image of a new drawing where the caret was", async () => {
        setModelData(editor.model, "<paragraph>a</paragraph><paragraph>[]</paragraph><paragraph>b</paragraph>");

        await editor.execute("insertHandwriting");

        expect(edit).toHaveBeenCalledExactlyOnceWith(null);
        expect(getData()).toBe(`<paragraph>a</paragraph><imageBlock src="${NEW}"></imageBlock><paragraph>b</paragraph>`);
        editor.execute("undo");
        expect(getData()).toBe("<paragraph>a</paragraph><paragraph></paragraph><paragraph>b</paragraph>");
    });

    it("puts the drawing as a block by its line of text, though the selection moves while it is open", async () => {
        setModelData(editor.model, "<paragraph>ab[]cd</paragraph><paragraph>e</paragraph>");
        edit.mockImplementationOnce(async () => {
            editor.model.change((writer) => {
                const root = editor.model.document.getRoot();
                if (root) writer.setSelection(root, "end");
            });
            return NEW;
        });

        await editor.execute("insertHandwriting");

        expect(getData()).toBe(
            `<imageBlock src="${NEW}"></imageBlock><paragraph>abcd</paragraph><paragraph>e</paragraph>`);
    });

    it.each([ null, undefined ])("inserts nothing for a drawing that answers %s", async (answer) => {
        setModelData(editor.model, "<paragraph>a[]</paragraph>");
        edit.mockResolvedValueOnce(answer);
        await editor.execute("insertHandwriting");
        expect(getData()).toBe("<paragraph>a</paragraph>");
    });

    it("opens the drawing again from the button on its image, and keeps the width and the caption", async () => {
        setModelData(editor.model, "<paragraph>[]a</paragraph>"
            + `<imageBlock resizedWidth="50%" src="${OLD}"><caption>Sketch</caption></imageBlock>`);
        const buttons = getEditButtons();
        expect(buttons).toHaveLength(1);
        expect(editor.getData()).not.toContain("tn-edit-handwriting");

        buttons[0].click();
        await vi.waitFor(() => expect(getData()).toContain(NEW));

        expect(edit).toHaveBeenCalledExactlyOnceWith(OLD);
        expect(getData()).toContain(`src="${NEW}"><caption>Sketch</caption></imageBlock>`);
        expect(getEditButtons()).toHaveLength(1);
        editor.execute("undo");
        expect(getData()).toContain(`src="${OLD}"`);
    });

    it("leaves an unchanged drawing, and removes the image of one left empty", async () => {
        setModelData(editor.model, `<paragraph>a</paragraph>[<imageBlock src="${OLD}"></imageBlock>]`);
        edit.mockResolvedValueOnce(undefined);
        await editor.execute("editHandwriting");
        expect(getData()).toContain(OLD);

        edit.mockResolvedValueOnce(null);
        await editor.execute("editHandwriting");
        expect(getData()).toBe("<paragraph>a</paragraph>");
    });

    it("finds the image again in a version of the note loaded meanwhile", async () => {
        setModelData(editor.model, `[<imageBlock src="${OLD}"></imageBlock>]`);
        edit.mockImplementationOnce(async () => {
            editor.setData(`<p>synced</p><figure class="image"><img src="${OLD}"></figure>`);
            return NEW;
        });
        await editor.execute("editHandwriting");
        expect(getData()).toBe(`<paragraph>synced</paragraph><imageBlock src="${NEW}"></imageBlock>`);

        edit.mockImplementationOnce(async () => {
            editor.setData("<p>gone</p>");
            return OLD;
        });
        await editor.execute("editHandwriting");
        expect(getData()).toContain(OLD);
    });

    it("offers editing for the images of drawings only", () => {
        const command = editor.commands.get("editHandwriting");
        setModelData(editor.model, "[<imageBlock src=\"api/attachments/a/image/photo.png\"></imageBlock>]");
        expect(command?.isEnabled).toBe(false);
        expect(getEditButtons()).toHaveLength(0);

        const setSrc = (src: string) => editor.model.change((writer) => {
            const image = editor.model.document.selection.getSelectedElement();
            if (image) writer.setAttribute("src", src, image);
        });
        setSrc(OLD);
        expect(command?.isEnabled).toBe(true);
        expect(getEditButtons()).toHaveLength(1);
        setSrc("photo.png");
        expect(getEditButtons()).toHaveLength(0);
    });

    it("registers both toolbar buttons, which run their commands", () => {
        const execute = vi.spyOn(editor, "execute").mockReturnValue(undefined);
        for (const [ name, label, command ] of [
            [ "drawingCanvas", "Handwriting", "insertHandwriting" ],
            [ "editHandwriting", "Edit handwriting", "editHandwriting" ]
        ]) {
            const button = editor.ui.componentFactory.create(name) as ButtonView;
            expect(button.label).toBe(label);
            button.fire("execute");
            expect(execute).toHaveBeenLastCalledWith(command);
        }
    });
});
