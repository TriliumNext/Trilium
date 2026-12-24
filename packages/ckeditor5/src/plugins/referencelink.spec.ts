import {
    _getModelData as getModelData, _getViewData as getViewData, _setModelData as setModelData,
    BlockQuote, ClassicEditor, ClipboardPipeline, Essentials, Heading, LinkEditing,
    type ModelElement, Paragraph
} from "ckeditor5";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import BlockReference from "./block_reference/block_reference.js";
import ReferenceLink, { getAttachmentId, getNoteId } from "./referencelink.js";

describe("ReferenceLink", () => {
    let editor: ClassicEditor;
    let getReferenceLinkTitle: ReturnType<typeof vi.fn>;
    let getReferenceLinkTitleSync: ReturnType<typeof vi.fn>;
    let loadReferenceLinkTitle: ReturnType<typeof vi.fn>;

    beforeEach(async () => {
        getReferenceLinkTitle = vi.fn(async () => "Some title");
        getReferenceLinkTitleSync = vi.fn(() => "Some title");
        loadReferenceLinkTitle = vi.fn(async () => undefined);
        editor = await createTestEditor([Essentials, Paragraph, LinkEditing, ReferenceLink], {
            referenceLink: {
                getTitle: getReferenceLinkTitle,
                getTitleSync: getReferenceLinkTitleSync,
                renderTitle: loadReferenceLinkTitle
            }
        });
    });

    it("loads the plugin, registers the schema and the command", () => {
        expect(editor.plugins.get(ReferenceLink)).toBeInstanceOf(ReferenceLink);
        expect(editor.commands.get("referenceLink")).toBeDefined();
        expect(editor.model.schema.isRegistered("reference")).toBe(true);
        expect(editor.model.schema.isInline("reference")).toBe(true);
        expect(editor.model.schema.isObject("reference")).toBe(true);
    });

    it("inserts a reference and warms the title cache when executed with a href", async () => {
        setModelData(editor.model, "<paragraph>foo[]bar</paragraph>");

        editor.execute("referenceLink", { href: "#root/noteAbc" });

        expect(getReferenceLinkTitle).toHaveBeenCalledWith("#root/noteAbc");

        // The element is only inserted from the async then-callback.
        await Promise.resolve();
        await Promise.resolve();

        const reference = findReference(editor);
        expect(reference).toBeDefined();
        expect(reference?.getAttribute("href")).toBe("#root/noteAbc");
    });

    it("does nothing when executed with an empty or whitespace-only href", async () => {
        setModelData(editor.model, "<paragraph>foo[]bar</paragraph>");

        editor.execute("referenceLink", { href: "   " });
        editor.execute("referenceLink", { href: "" });

        await Promise.resolve();
        await Promise.resolve();

        expect(getReferenceLinkTitle).not.toHaveBeenCalled();
        expect(findReference(editor)).toBeUndefined();
    });

    describe("pasted links to notes (#12842)", () => {
        /** A link of this page as Chromium writes it when copying rendered content. */
        const absolute = (hash: string) => new URL(hash, document.baseURI).href;

        function paste(html: string) {
            setModelData(editor.model, "<paragraph>[]</paragraph>");
            editor.plugins.get(ClipboardPipeline).fire("inputTransformation", {
                content: editor.data.processor.toView(html),
                dataTransfer: { getData: () => "", setData: () => {} },
                method: "paste"
            });
            return editor.getData();
        }

        it("makes the links of this page that Chromium made absolute relative again", () => {
            expect(paste(`<a href="${absolute("#root/abc?block=x")}">text</a>`))
                .toBe('<p><a href="#root/abc?block=x">text</a></p>');
            expect(paste(`<a class="reference-link" href="${absolute("#root/p/abc")}">T</a>`))
                .toBe('<p><a class="reference-link" href="#root/p/abc">Some title</a></p>');
        });

        it("turns an app link into a link to the note", () => {
            expect(paste(`<a class="reference-link" href="trilium://notes/root/pppp/abcd">T</a>`))
                .toBe('<p><a class="reference-link" href="#root/pppp/abcd">Some title</a></p>');
            expect(paste(`<span><a class="reference-link" href="trilium-dev://notes/root/abcd">T</a></span>`))
                .toBe('<p><a class="reference-link" href="#root/abcd">Some title</a></p>');
            // A link without the root, as a person writes it, and one that lost its class on the way.
            expect(paste(`<a href="trilium://notes/abcd">text</a>`))
                .toBe('<p><a href="#root/abcd">text</a></p>');
            expect(paste(`<a href="trilium://notes/pppp/abcd">text</a>`))
                .toBe('<p><a href="#root/pppp/abcd">text</a></p>');
            // A link to blocks keeps them.
            expect(paste(`<a class="reference-link" href="trilium://notes/root/abcd?block=s1:e1">T</a>`))
                .toBe('<p><a class="reference-link" href="#root/abcd?block=s1:e1">Some title</a></p>');
        });

        it("keeps the links of other pages and other anchors", () => {
            for (const href of [
                "https://example.com/#root/abc",
                "https://example.com/docs#root",
                "trilium://search/abcd",
                "trilium://notes/not a note",
                absolute("#rootcause"),
                absolute("#heading"),
                "#root/abc"
            ]) {
                const escaped = href.replaceAll("&", "&amp;");
                expect(paste(`<a href="${escaped}">text</a>`))
                    .toBe(`<p><a href="${escaped}">text</a></p>`);
            }
        });

        it("keeps an anchor without an address and one whose address is not a URL", () => {
            expect(paste(`<a name="top">text</a>`)).toBe("<p>text</p>");
            expect(paste(`<a href="http://[bad#root/abc">text</a>`))
                .toBe(`<p><a href="http://[bad#root/abc">text</a></p>`);
        });
    });

    describe("anchored insertion during the title fetch (#10663)", () => {
        let resolveTitle: () => void = () => {};

        beforeEach(() => {
            getReferenceLinkTitle.mockImplementation(
                () =>
                    new Promise<void>((resolve) => {
                        resolveTitle = resolve;
                    })
            );
        });

        it("inserts at the position captured at execute time even when typing continues during the fetch", async () => {
            setModelData(editor.model, "<paragraph>foo[]</paragraph>");

            editor.execute("referenceLink", { href: "#root/noteAbc" });

            // Simulate the user continuing to type while the title fetch is still pending.
            editor.execute("insertText", { text: " BBB" });

            resolveTitle();
            await Promise.resolve();
            await Promise.resolve();

            const data = getModelData(editor.model, { withoutSelection: true });
            expect(data).toBe('<paragraph>foo<reference href="#root/noteAbc"></reference> BBB</paragraph>');

            // The caret must stay where typing left it, not get yanked back onto the reference.
            const selection = editor.model.document.selection;
            const reference = findReference(editor);
            expect(reference).toBeDefined();
            if (!reference) {
                return;
            }
            const afterReference = editor.model.createPositionAfter(reference);
            expect(selection.getFirstPosition()?.isEqual(afterReference)).toBe(false);
        });

        it("puts the caret after the link when the selection has not moved during the fetch", async () => {
            setModelData(editor.model, "<paragraph>foo[]</paragraph>");

            editor.execute("referenceLink", { href: "#root/noteAbc" });

            resolveTitle();
            await Promise.resolve();
            await Promise.resolve();

            const reference = findReference(editor);
            expect(reference).toBeDefined();
            if (!reference) {
                return;
            }

            const selection = editor.model.document.selection;
            expect(selection.isCollapsed).toBe(true);
            const afterReference = editor.model.createPositionAfter(reference);
            expect(selection.getFirstPosition()?.isEqual(afterReference)).toBe(true);
        });

        it("does not insert when the picked context was deleted during the fetch", async () => {
            setModelData(editor.model, "<paragraph>foo[]</paragraph>");

            editor.execute("referenceLink", { href: "#root/noteAbc" });

            const root = editor.model.document.getRoot();
            expect(root).toBeDefined();
            if (root) {
                editor.model.change((writer) => {
                    for (const child of Array.from(root.getChildren())) {
                        writer.remove(child);
                    }
                });
            }

            resolveTitle();
            await Promise.resolve();
            await Promise.resolve();

            expect(findReference(editor)).toBeUndefined();
        });

        it("inserts at the position it is given instead of the selection", async () => {
            setModelData(editor.model, "<paragraph>foo[]bar</paragraph>");
            const paragraph = editor.model.document.getRoot()?.getChild(0);
            if (!paragraph) {
                throw new Error("The paragraph is missing.");
            }

            editor.execute("referenceLink", {
                href: "#root/noteAbc", position: editor.model.createPositionAt(paragraph, 0)
            });
            resolveTitle();
            await Promise.resolve();
            await Promise.resolve();

            expect(getModelData(editor.model, { withoutSelection: true })).toBe(
                "<paragraph><reference href=\"#root/noteAbc\"></reference>foobar</paragraph>"
            );
        });
    });

    it("titles a reference by its stored title, or else its address, without a host", async () => {
        const hostless =
            await createTestEditor([ Essentials, Paragraph, LinkEditing, ReferenceLink ]);
        setModelData(hostless.model, "<paragraph>"
            + "<reference href=\"#root/a\" storedTitle=\"Stored\"></reference>"
            + "<reference href=\"#root/b\"></reference></paragraph>");

        const anchors = hostless.editing.view.getDomRoot()?.querySelectorAll("a.reference-link");
        expect([ ...anchors ?? [] ].map((anchor) => anchor.textContent))
            .toEqual([ "Stored", "#root/b" ]);
    });

    it("is enabled where text is allowed and disabled where it is not", () => {
        const command = editor.commands.get("referenceLink");

        setModelData(editor.model, "<paragraph>foo[]bar</paragraph>");
        expect(command?.isEnabled).toBe(true);

        // Disallow `reference` everywhere so the schema check in refresh() fails
        // while keeping a real, renderable selection container.
        editor.model.schema.addChildCheck((_context, def) => {
            if (def.name === "reference") {
                return false;
            }
        });

        setModelData(editor.model, "<paragraph>foo[]bar</paragraph>");
        command?.refresh();
        expect(command?.isEnabled).toBe(false);
    });

    it("upcasts an <a class=\"reference-link\"> into a reference element", () => {
        editor.setData('<p><a class="reference-link" href="#root/noteAbc">Some title</a></p>');

        const reference = findReference(editor);
        expect(reference).toBeDefined();
        expect(reference?.getAttribute("href")).toBe("#root/noteAbc");
        expect(reference?.getAttribute("storedTitle")).toBe("Some title");
    });

    it("renders the reference as an inline widget in the editing view and loads its title", () => {
        editor.setData('<p><a class="reference-link" href="#root/noteAbc">Some title</a></p>');

        const view = getViewData(editor.editing.view);
        expect(view).toContain("reference-link");
        expect(view).toContain("ck-widget");

        // Force the UIElement's render callback to run so `renderTitle` is invoked.
        const domRoot = editor.editing.view.getDomRoot();
        const anchor = domRoot?.querySelector("a.reference-link");
        expect(anchor).not.toBeNull();
        expect(loadReferenceLinkTitle).toHaveBeenCalledTimes(1);
        expect(loadReferenceLinkTitle.mock.calls[0]?.[1]).toBe("#root/noteAbc");
        expect(loadReferenceLinkTitle.mock.calls[0]?.[2]).toBe("Some title");
    });

    it("shows the title it reads itself without a host to render it", () => {
        editor.config.set("referenceLink", { renderTitle: undefined });
        getReferenceLinkTitleSync.mockReturnValue("Synced title");

        editor.setData('<p><a class="reference-link" href="#root/noteAbc">Stored</a></p>');

        const anchor = editor.editing.view.getDomRoot()?.querySelector("a.reference-link");
        expect(anchor?.textContent).toBe("Synced title");
        expect(getReferenceLinkTitleSync)
            .toHaveBeenCalledWith("#root/noteAbc", "Stored", undefined);
        expect(loadReferenceLinkTitle).not.toHaveBeenCalled();
    });

    it("shows a placeholder's file name, then redraws it as a titled link once uploaded", () => {
        setModelData(editor.model, "<paragraph>[]</paragraph>");
        const reference = editor.model.change((writer) => {
            const element = writer.createElement("reference", {
                href: "",
                uploadId: "u1",
                uploadFileName: "report.pdf"
            });
            editor.model.insertContent(element);
            return element;
        });
        const findAnchor = () =>
            editor.editing.view.getDomRoot()?.querySelector("a.reference-link");

        expect(findAnchor()?.textContent).toBe("report.pdf");
        expect(findAnchor()?.querySelector(".bx-spin")).not.toBeNull();
        expect(loadReferenceLinkTitle).not.toHaveBeenCalled();

        editor.model.change((writer) => {
            writer.setAttribute("href", "#root/abc", reference);
            writer.removeAttribute("uploadFileName", reference);
        });

        expect(findAnchor()?.getAttribute("href")).toBe("#root/abc");
        expect(findAnchor()?.querySelector(".bx-spin")).toBeNull();
        expect(loadReferenceLinkTitle)
            .toHaveBeenCalledWith(expect.anything(), "#root/abc", undefined, undefined);
    });

    it("redraws the links to a changed attachment and removes those to a deleted one", () => {
        const attachmentHref = (id: string) =>
            `#root/owner?viewMode=attachments&amp;attachmentId=${id}`;
        editor.setData(
            `<p><a class="reference-link" href="${attachmentHref("renamed")}">a</a></p>` +
            `<p><a class="reference-link" href="${attachmentHref("deleted")}">b</a></p>` +
            "<p><a class=\"reference-link\" href=\"#root/noteAbc\">c</a></p>"
        );
        loadReferenceLinkTitle.mockClear();

        editor.plugins.get("ReferenceLinkEditing").updateAttachmentLinks([
            { attachmentId: "renamed", isDeleted: false },
            { attachmentId: "deleted", isDeleted: true }
        ]);

        const redrawnHrefs = new Set(loadReferenceLinkTitle.mock.calls.map(([ , href ]) => href));
        const renamedHref = "#root/owner?viewMode=attachments&attachmentId=renamed";
        expect([ ...redrawnHrefs ]).toEqual([ renamedHref ]);
        expect(getModelData(editor.model, { withoutSelection: true })).toBe(
            `<paragraph><reference href="${renamedHref}" storedTitle="a"></reference></paragraph>` +
            "<paragraph></paragraph>" +
            "<paragraph><reference href=\"#root/noteAbc\" storedTitle=\"c\"></reference></paragraph>"
        );
        // The removal records a change made elsewhere, so undo cannot bring the link back.
        expect(editor.commands.get("undo")?.isEnabled).toBe(false);
    });

    it("redraws the links to a renamed attachment without changing the document", () => {
        const href = "#root/owner?viewMode=attachments&attachmentId=renamed";
        editor.setData(
            "<p><a class=\"reference-link\" "
            + "href=\"#root/owner?viewMode=attachments&amp;attachmentId=renamed\">a</a></p>"
        );
        const before = getModelData(editor.model);
        loadReferenceLinkTitle.mockClear();

        editor.plugins.get("ReferenceLinkEditing").updateAttachmentLinks([
            { attachmentId: "renamed", isDeleted: false }
        ]);

        expect(loadReferenceLinkTitle)
            .toHaveBeenCalledWith(expect.anything(), href, "a", undefined);
        expect(getModelData(editor.model)).toBe(before);
    });

    it("redraws the links to a renamed note without changing the document, and only those", () => {
        const titles: Record<string, string> = {
            "#root/renamed": "Old",
            "#root/parent/renamed": "Old",
            "#root/unchanged": "Same",
            "#root/unlisted": "Old"
        };
        getReferenceLinkTitleSync.mockImplementation((href: string) => titles[href]);
        editor.setData(
            "<p><a class=\"reference-link\" href=\"#root/renamed\">a</a>"
            + "<a class=\"reference-link\" href=\"#root/parent/renamed\">b</a></p>"
            + "<p><a class=\"reference-link\" href=\"#root/unchanged\">c</a></p>"
            + "<p><a class=\"reference-link\" href=\"#root/unlisted\">d</a></p>"
            + "<p><a href=\"#root/renamed\">e</a></p>"
        );
        // Anchors that only look like references: a plain link to the renamed note, and one
        // without an address.
        const domRoot = editor.editing.view.getDomRoot();
        domRoot?.querySelector("a:not(.reference-link)")?.classList.add("reference-link");
        domRoot?.appendChild(document.createElement("a")).classList.add("reference-link");
        const before = getModelData(editor.model);
        const references = editor.plugins.get("ReferenceLinkEditing");
        const redrawnHrefs = () =>
            [ ...new Set(loadReferenceLinkTitle.mock.calls.map(([ , href ]) => href)) ];

        loadReferenceLinkTitle.mockClear();
        references.refreshNoteLinks([ "renamed", "unchanged" ]);
        references.refreshNoteLinks([]);
        expect(redrawnHrefs()).toEqual([]);

        titles["#root/renamed"] = titles["#root/parent/renamed"] = titles["#root/unlisted"] = "New";
        references.refreshNoteLinks([ "renamed", "unchanged" ]);
        expect(redrawnHrefs()).toEqual([ "#root/renamed", "#root/parent/renamed" ]);
        expect(getModelData(editor.model)).toBe(before);

        // Drawn with the new title, so the next change of the note leaves them alone.
        loadReferenceLinkTitle.mockClear();
        references.refreshNoteLinks([ "renamed" ]);
        expect(redrawnHrefs()).toEqual([]);
    });

    describe("links to blocks of the note in the editor", () => {
        const LINKS = "<p><a class=\"reference-link\" href=\"#root/abc?block=h\">a</a>"
            + "<a class=\"reference-link\" href=\"#root/parent/abc?block=p:h\">b</a>"
            + "<a class=\"reference-link\" href=\"#root/def?block=h\">c</a>"
            + "<a class=\"reference-link\" href=\"#root/abc\">d</a></p>";
        const OWN_LINKS = [ "#root/abc?block=h", "#root/parent/abc?block=p:h" ];

        /** An editor on the note `abc`, with or without the block ids of `BlockReference`. */
        function createNoteEditor(plugins = [ BlockQuote, Heading, BlockReference ]) {
            const allPlugins = [ Essentials, Paragraph, LinkEditing, ReferenceLink, ...plugins ];
            return createTestEditor(allPlugins, {
                getNoteId: () => "abc",
                referenceLink: {
                    getTitle: getReferenceLinkTitle,
                    getTitleSync: getReferenceLinkTitleSync,
                    renderTitle: loadReferenceLinkTitle
                }
            });
        }

        it("gives the host the content of the editor to read their text from", async () => {
            const noteEditor = await createNoteEditor([]);
            const domRoot = noteEditor.editing.view.getDomRoot();
            const expected = [ [ OWN_LINKS[0], true ], [ OWN_LINKS[1], true ],
                [ "#root/def?block=h", false ], [ "#root/abc", false ] ];

            noteEditor.setData(LINKS);
            expect(loadReferenceLinkTitle.mock.calls.map(([ , href, , content ]) =>
                [ href, content === domRoot ])).toStrictEqual(expected);
            getReferenceLinkTitleSync.mockClear();
            noteEditor.getData();
            expect(getReferenceLinkTitleSync.mock.calls.map(([ href, , content ]) =>
                [ href, content === domRoot ])).toStrictEqual(expected);

            // An editor that does not name its note has no links to blocks of its own.
            loadReferenceLinkTitle.mockClear();
            editor.setData(LINKS);
            expect(loadReferenceLinkTitle.mock.calls.map((args) => args[3]))
                .toStrictEqual([ undefined, undefined, undefined, undefined ]);
        });

        it("redraws the links to blocks whose text changed, but not the document", async () => {
            const noteEditor = await createNoteEditor();
            vi.useFakeTimers();
            onTestFinished(() => {
                vi.useRealTimers();
            });
            noteEditor.setData("<h2 data-trilium-block-id=\"h\">Intro</h2>"
                + "<p data-trilium-block-id=\"p\">Text</p>" + LINKS
                + "<blockquote><p>Quote</p></blockquote>");
            const domRoot = noteEditor.editing.view.getDomRoot();
            // An anchor that only looks like a reference.
            domRoot?.appendChild(document.createElement("a")).classList.add("reference-link");
            vi.runAllTimers();
            const dataChanges = vi.fn();
            noteEditor.model.document.on("change:data", dataChanges);
            const getBlock = (index: number) =>
                noteEditor.model.document.getRoot()?.getChild(index) as ModelElement;
            const type = (index: number) => {
                noteEditor.model.change((writer) => writer.setSelection(getBlock(index), "end"));
                noteEditor.execute("insertText", { text: "!" });
            };
            // The href of each title drawn again, and whether it is the title of that link,
            // drawn from the content of the editor.
            const redrawn = () => {
                const calls = loadReferenceLinkTitle.mock.calls.map(([ title, href, , dom ]) => {
                    const linkTitle = domRoot?.querySelector(`a[href="${href}"] > span`);
                    return [ href, title === linkTitle && dom === domRoot ];
                });
                loadReferenceLinkTitle.mockClear();
                return calls;
            };

            loadReferenceLinkTitle.mockClear();
            type(0);
            expect(redrawn()).toStrictEqual([]);
            vi.advanceTimersByTime(300);
            expect(redrawn()).toStrictEqual([ [ OWN_LINKS[0], true ], [ OWN_LINKS[1], true ] ]);

            type(1);
            vi.runAllTimers();
            expect(redrawn()).toStrictEqual([ [ OWN_LINKS[1], true ] ]);

            noteEditor.model.change((writer) => writer.remove(getBlock(3)));
            vi.runAllTimers();
            expect(redrawn()).toStrictEqual([ [ OWN_LINKS[0], true ], [ OWN_LINKS[1], true ] ]);
            expect(dataChanges).toHaveBeenCalledTimes(3);

            // A change of the note redraws the other links only.
            getReferenceLinkTitleSync.mockReturnValue("Renamed");
            noteEditor.plugins.get("ReferenceLinkEditing").refreshNoteLinks([ "abc", "def" ]);
            expect(new Set(loadReferenceLinkTitle.mock.calls.map(([ , href ]) => href)))
                .toStrictEqual(new Set([ "#root/def?block=h", "#root/abc" ]));
        });
    });

    it("reads the attachment a link points to, and none from a note link or a missing href", () => {
        expect(getAttachmentId("#root/owner?viewMode=attachments&attachmentId=att1")).toBe("att1");
        expect(getAttachmentId("#root/noteAbc")).toBeNull();
        expect(getAttachmentId(undefined)).toBeNull();
    });

    it("reads the note a link points to, or the attachment's owner, from its note path", () => {
        expect(getNoteId("#root/parentAbc/noteAbc")).toBe("noteAbc");
        expect(getNoteId("#root/owner?viewMode=attachments&attachmentId=att1")).toBe("owner");
        expect(getNoteId("#root")).toBe("root");
        expect(getNoteId("")).toBeNull();
        expect(getNoteId(undefined)).toBeNull();
    });

    it("dataDowncasts a reference back to an anchor, resolving the title synchronously", () => {
        editor.setData('<p><a class="reference-link" href="#root/noteAbc"><span>old</span></a></p>');

        const data = editor.getData();

        expect(getReferenceLinkTitleSync)
            .toHaveBeenCalledWith("#root/noteAbc", "old", undefined);
        expect(data).toContain('class="reference-link"');
        expect(data).toContain('href="#root/noteAbc"');
        expect(data).toContain("Some title");
    });

    it("saves the title that the host gives for the saved content, which other users can read", async () => {
        const getSavedTitle = vi.fn((_href: string, storedTitle?: string) => storedTitle ?? "none");
        const sharedEditor = await createTestEditor([Essentials, Paragraph, LinkEditing, ReferenceLink], {
            referenceLink: {
                getTitle: getReferenceLinkTitle, getTitleSync: () => "Secret title", getSavedTitle
            }
        });

        sharedEditor.setData('<p><a class="reference-link" href="#root/a">Stored</a>'
            + '<a class="reference-link" href="#root/b"></a></p>');
        const data = sharedEditor.getData();
        expect(data).toContain(">Stored</a>");
        expect(data).toContain(">none</a>");
        expect(data).not.toContain("Secret title");

        // A link the user inserts carries the title that they see.
        setModelData(sharedEditor.model, "<paragraph>[]</paragraph>");
        sharedEditor.execute("referenceLink", { href: "#root/c" });
        await vi.waitFor(() => expect(sharedEditor.getData()).toContain(">Some title</a>"));
    });

    it("titles a reference with its stored title, or else its href, without referenceLink", async () => {
        const plainEditor = await createTestEditor([Essentials, Paragraph, LinkEditing, ReferenceLink]);

        plainEditor.setData('<p><a class="reference-link" href="#root/noteAbc">Stored</a></p>');
        expect(plainEditor.getData()).toContain(">Stored</a>");

        setModelData(plainEditor.model, "<paragraph>[]</paragraph>");
        plainEditor.execute("referenceLink", { href: "#root/noteNew" });
        await vi.waitFor(() => expect(plainEditor.getData()).toContain('href="#root/noteNew">#root/noteNew</a>'));
    });

    it("maps a view position inside the reference widget to a model position outside of it", () => {
        editor.setData('<p><a class="reference-link" href="#root/noteAbc">Some title</a></p>');

        const reference = findReference(editor);
        expect(reference).toBeDefined();
        const referenceView = reference ? editor.editing.mapper.toViewElement(reference) : undefined;
        expect(referenceView).toBeDefined();
        if (!referenceView) {
            return;
        }

        // A position *inside* the reference widget must be remapped to a model position
        // outside the `reference` element (the predicate matches on the .reference-link class).
        const viewPosition = editor.editing.view.createPositionAt(referenceView, 0);
        const modelPosition = editor.editing.mapper.toModelPosition(viewPosition);

        expect(modelPosition.parent.is("element", "reference")).toBe(false);
    });

    it("suppresses the default link opener so reference links are not opened in a new tab", () => {
        editor.setData('<p><a class="reference-link" href="#root/noteAbc">Some title</a></p>');

        const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

        const anchor = document.createElement("a");
        anchor.setAttribute("href", "#root/noteAbc");

        editor.editing.view.document.fire("click", {
            domTarget: anchor,
            domEvent: { ctrlKey: true, metaKey: true },
            preventDefault: () => {}
        });

        // Our registered opener returns true, so the default window.open path is skipped.
        expect(openSpy).not.toHaveBeenCalled();

        openSpy.mockRestore();
    });

    it("replaces the reference it is given with one to the new href, in one undo step", async () => {
        editor.setData('<p>a<a class="reference-link" href="#root/gone">Gone</a>b</p>');

        editor.execute("referenceLink", { href: "#root/noteNew", replace: findReference(editor) });
        await Promise.resolve();
        await Promise.resolve();

        expect(getModelData(editor.model, { withoutSelection: true }))
            .toBe('<paragraph>a<reference href="#root/noteNew" storedTitle="Some title"></reference>b</paragraph>');

        editor.execute("undo");

        expect(getModelData(editor.model, { withoutSelection: true }))
            .toBe('<paragraph>a<reference href="#root/gone" storedTitle="Gone"></reference>b</paragraph>');
    });

    it("saves the last title it saved for a link whose note goes missing while the editor is open", () => {
        let liveTitle: string | undefined = "Renamed";
        getReferenceLinkTitleSync.mockImplementation((_href: string, storedTitle?: string) =>
            liveTitle ?? storedTitle ?? "[missing note]");
        editor.setData('<p><a class="reference-link" href="#root/noteAbc">Loaded</a></p>');

        expect(editor.getData()).toContain(">Renamed</a>");

        liveTitle = undefined;

        expect(editor.getData()).toContain(">Renamed</a>");
    });

    it("asks to fix a reference to a missing note when it is clicked, and not one to a note", () => {
        const fixReferenceLink = vi.fn();
        loadReferenceLinkTitle.mockImplementation(async (el: HTMLElement, href: string) => {
            el.classList.toggle("reference-link-missing", href === "#root/gone");
        });
        editor.config.set("referenceLink", { fixLink: fixReferenceLink });
        editor.setData(
            '<p><a class="reference-link" href="#root/noteAbc">Fine</a>'
            + '<a class="reference-link" href="#root/gone">Gone</a></p>'
        );
        const titles = editor.editing.view.getDomRoot()?.querySelectorAll("a.reference-link > span");
        const click = (domTarget: Element | undefined) => editor.editing.view.document.fire("click", {
            domTarget,
            domEvent: {},
            preventDefault: () => {}
        });

        click(titles?.[0]);
        expect(fixReferenceLink).not.toHaveBeenCalled();

        click(titles?.[1]);
        expect(fixReferenceLink).toHaveBeenCalledTimes(1);
        expect(fixReferenceLink.mock.calls[0]?.[0]).toBe("Gone");

        const execute = vi.spyOn(editor, "execute");
        fixReferenceLink.mock.calls[0]?.[1]("#root/noteNew");
        expect(execute).toHaveBeenCalledWith("referenceLink", {
            href: "#root/noteNew",
            replace: findReference(editor)?.nextSibling
        });
    });

    it("asks with no title for a missing reference without one, and not for what only looks like one", () => {
        const fixReferenceLink = vi.fn();
        loadReferenceLinkTitle.mockImplementation(async (el: HTMLElement) => {
            el.classList.add("reference-link-missing");
        });
        editor.config.set("referenceLink", { fixLink: fixReferenceLink });
        editor.setData(
            '<p><a class="reference-link" href="#root/gone"></a><a href="https://x.org">x</a></p>'
        );
        const domRoot = editor.editing.view.getDomRoot();
        const hyperlink = domRoot?.querySelector("a:not(.reference-link)");
        const detached = document.createElement("a");
        for (const anchor of [ hyperlink, detached ]) {
            anchor?.classList.add("reference-link");
            anchor?.append(Object.assign(document.createElement("span"), {
                className: "reference-link-missing"
            }));
        }
        const click = (domTarget: Element | null | undefined) =>
            editor.editing.view.document.fire("click", {
                domTarget,
                domEvent: {},
                preventDefault: () => {}
            });

        click(hyperlink?.querySelector("span"));
        click(detached.querySelector("span"));
        expect(fixReferenceLink).not.toHaveBeenCalled();

        click(domRoot?.querySelector("a.reference-link > span"));
        expect(fixReferenceLink).toHaveBeenCalledTimes(1);
        expect(fixReferenceLink.mock.calls[0]?.[0]).toBe("");
    });

    it("does not replace a reference deleted while the title of its replacement loads", async () => {
        editor.setData('<p>a<a class="reference-link" href="#root/gone">Gone</a>b</p>');

        editor.execute("referenceLink", { href: "#root/noteNew", replace: findReference(editor) });
        editor.model.change((writer) => {
            const reference = findReference(editor);
            if (reference) {
                writer.remove(reference);
            }
        });
        await Promise.resolve();
        await Promise.resolve();

        expect(getModelData(editor.model, { withoutSelection: true })).toBe("<paragraph>ab</paragraph>");
    });
});

function findReference(editor: ClassicEditor) {
    const root = editor.model.document.getRoot();
    if (!root) {
        return undefined;
    }
    for (const item of editor.model.createRangeIn(root).getItems()) {
        if (item.is("element", "reference")) {
            return item;
        }
    }
    return undefined;
}
