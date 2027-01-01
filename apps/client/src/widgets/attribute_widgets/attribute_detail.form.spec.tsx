import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type { Attribute } from "../../services/attribute_parser";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import AttributeDetailWidget, {
    AttributeDetail, type AttributeDetailOpts, AttributeForm, getAttrType
} from "./attribute_detail";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string, values: Record<string, unknown> = {}) =>
        [ key, ...Object.entries(values).map(([ name, value ]) => `${name}=${value}`) ].join(" ")
}));

/** The props of the target field, which has a spec of its own. */
const autocomplete = vi.hoisted(() => ({
    props: undefined as { noteId?: string, noteIdChanged(noteId?: string): void } | undefined
}));
vi.mock("../react/NoteAutocomplete", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../react/NoteAutocomplete")>()),
    default: (props: NonNullable<typeof autocomplete.props>) => {
        autocomplete.props = props;
        return <input />;
    }
}));

let related: { results: { noteId: string; notePathArray: string[] }[]; count: number };
let post: MockInstance<typeof server.post>;

beforeEach(() => {
    related = { results: [], count: 0 };
    vi.spyOn(server, "get").mockResolvedValue([]);
    post = vi.spyOn(server, "post").mockImplementation(async () => related);
    appContext.tabManager =
        { getActiveContext: () => undefined } as unknown as typeof appContext.tabManager;
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("editing in the attribute form", () => {
    it("edits the name and the value of a label in place", async () => {
        const attribute: Attribute = { type: "label", name: "author", value: "Ada" };
        const { container, onAttributesChanged } = await renderForm(attribute);

        // Characters that a name cannot hold are dropped.
        await type(container, ".attr-input-name", "co-author!");
        expect(attribute.name).toBe("coauthor");
        await type(container, ".attr-input-value", "Grace");
        expect(attribute.value).toBe("Grace");
        await toggle(container, "attr-inheritable");
        expect(attribute.isInheritable).toBe(true);
        expect(fieldOf(container, "[id^='attr-inheritable']").checked).toBe(true);
        expect(onAttributesChanged).toHaveBeenCalledTimes(3);
        // The very object it was given: the host finds the attribute by its identity.
        expect(onAttributesChanged.mock.calls[0][0][1]).toBe(attribute);
    });

    it("waits for the end of a composition before it changes the attribute", async () => {
        const attribute: Attribute = { type: "label", name: "author", value: "" };
        const { container, onAttributesChanged } = await renderForm(attribute);
        for (const [ selector, key ] of [
            [ ".attr-input-name", "name" ], [ ".attr-input-value", "value" ]
        ] as const) {
            const before = attribute[key];
            const field = fieldOf(container, selector);
            await act(async () => {
                field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
            });
            await type(container, selector, "作者");
            expect(attribute[key]).toBe(before);
            await act(async () => {
                field.dispatchEvent(new Event("compositionend", { bubbles: true }));
            });
            expect(attribute[key]).toBe("作者");
        }
        expect(onAttributesChanged).toHaveBeenCalledTimes(2);
    });

    it("types a system label into the field of its kind", async () => {
        const plain = await renderForm({ type: "label", name: "author", value: "" });
        expect(plain.container.querySelector("select.attr-input-value")).toBeNull();
        expect(plain.container.querySelector(".attr-detail-system-badge")).toBeNull();

        const attribute: Attribute = { type: "label", name: "sortDirection", value: "asc" };
        const { container } = await renderForm(attribute);
        expect(container.querySelector(".attr-detail-system-badge")).not.toBeNull();
        const select = container.querySelector<HTMLSelectElement>("select.attr-input-value");
        expect(select).not.toBeNull();
        await act(async () => {
            if (select) select.value = "desc";
            select?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(attribute.value).toBe("desc");
    });

    it("writes the settings of a number definition into its value", async () => {
        const attribute: Attribute = {
            type: "label", name: "label:price", value: "promoted,single,number,precision=2"
        };
        const { container } = await renderForm(attribute);
        expect(fieldOf(container, ".attr-input-name").value).toBe("price");
        expect(fieldOf(container, ".attr-input-number-precision").value).toBe("2");

        await type(container, ".attr-input-number-precision", "3");
        expect(attribute.value).toBe("promoted,single,number,precision=3");
        await type(container, ".attr-input-promoted-alias", "Cost");
        expect(attribute.value).toBe("promoted,alias=Cost,single,number,precision=3");
        await toggle(container, "attr-multiplicity");
        expect(attribute.value).toBe("promoted,alias=Cost,multi,number,precision=3");
        await toggle(container, "attr-multiplicity");
        expect(attribute.value).toBe("promoted,alias=Cost,single,number,precision=3");
        await toggle(container, "attr-multiplicity");
        await toggle(container, "attr-promoted");
        expect(attribute.value).toBe("alias=Cost,multi,number,precision=3");
        await type(container, ".attr-input-name", "cost");
        expect(attribute.name).toBe("label:cost");
    });

    it("points a relation at the note that is picked, and at none once it is cleared", async () => {
        const target = buildNote({ title: "Target" });
        const attribute: Attribute = { type: "relation", name: "author", value: "" };
        const { onAttributesChanged } = await renderForm(attribute);
        expect(autocomplete.props?.noteId).toBeUndefined();
        await act(async () => autocomplete.props?.noteIdChanged(target.noteId));
        expect(attribute.value).toBe(target.noteId);
        await act(async () => autocomplete.props?.noteIdChanged(undefined));
        expect(attribute.value).toBe("");
        expect(onAttributesChanged).toHaveBeenCalledTimes(2);
    });

    it("completes a definition with bare names, and a label with the names as stored", async () => {
        vi.mocked(server.get).mockImplementation(
            async () => [ "zebra", "label:zone" ] as never);
        const suggested = async (name: string) => {
            const { container } = await renderForm({ type: "label", name, value: "promoted" });
            await act(async () => fieldOf(container, ".attr-input-name").focus());
            await type(container, ".attr-input-name", "z");
            return await vi.waitFor(() => {
                const items = [ ...document.querySelectorAll(".form-autocomplete-dropdown li") ];
                expect(items).toHaveLength(2);
                return items.map((item) => item.querySelector(".attr-name-suggestion")
                    ?.textContent?.trim());
            });
        };
        expect(await suggested("label:x")).toEqual([ "zebra", "zone" ]);
        for (const container of document.querySelectorAll("body > div")) {
            await act(async () => render(null, container));
        }
        expect(await suggested("x")).toEqual([ "zebra", "label:zone" ]);
    });

    it("turns a definition of a label into one of a relation, and back", async () => {
        const attribute: Attribute =
            { type: "label", name: "label:owner", value: "promoted,single,date" };
        const { container } = await renderForm(attribute);

        await pickType(container, "attribute_detail.relation_type");
        expect(attribute).toMatchObject({ name: "relation:owner", value: "promoted,single" });
        await type(container, ".attr-input-inverse-relation", "owned by");
        expect(attribute.value).toBe("promoted,single,inverse=ownedby");
        expect(fieldOf(container, ".attr-input-inverse-relation").value).toBe("ownedby");

        await pickType(container, "attribute_detail.select_type");
        expect(attribute).toMatchObject({ name: "label:owner", value: "promoted,single,select" });
        expect(container.querySelector(".attr-input-inverse-relation")).toBeNull();
    });

    it("turns a label into a translation and back by its language", async () => {
        const attribute: Attribute = { type: "label", name: "greeting", value: "Salut" };
        const { container, onAttributesChanged } = await renderForm(attribute);
        expect(languageOf(container)).toBe("attribute_detail.translation_language_default");

        await pickLanguage(container, "Română");
        expect(attribute).toMatchObject({ name: "locale:ro:greeting", value: "Salut" });
        expect(languageOf(container)).toBe("Română");
        expect(fieldOf(container, ".attr-input-name").value).toBe("greeting");
        // The language stays while the name is edited.
        await type(container, ".attr-input-name", "welcome");
        expect(attribute.name).toBe("locale:ro:welcome");

        await pickLanguage(container, "attribute_detail.translation_language_default");
        expect(attribute.name).toBe("welcome");
        expect(onAttributesChanged).toHaveBeenCalledTimes(3);
    });

    it("offers a language only for a label that can have translations", async () => {
        const offers = async (attribute: Attribute, isOwned = true) => {
            const { container } = await renderForm(attribute, { isOwned });
            return !!container.querySelector(".attr-input-language");
        };
        expect(await offers({ type: "label", name: "executeTitle", value: "Start" })).toBe(true);
        expect(await offers({ type: "label", name: "color", value: "red" })).toBe(false);
        expect(await offers({ type: "label", name: "label:mood", value: "promoted" })).toBe(false);
        expect(await offers({ type: "relation", name: "author", value: "" })).toBe(false);
        expect(await offers({ type: "label", name: "greeting", value: "" }, false)).toBe(false);

        // A translation given the name of a setting becomes that setting.
        const attribute: Attribute = { type: "label", name: "locale:ro:greeting", value: "Salut" };
        const { container } = await renderForm(attribute);
        await type(container, ".attr-input-name", "color");
        expect(attribute.name).toBe("color");
        expect(container.querySelector(".attr-input-language")).toBeNull();
    });

    it("shows the language of an inherited translation without a way to change it", async () => {
        const { container } = await renderForm(
            { type: "label", name: "locale:ro:greeting", value: "Salut" }, { isOwned: false });
        expect(fieldOf(container, ".attr-input-name").value).toBe("greeting");
        expect(languageOf(container)).toBe("Română");
        const button = container.querySelector<HTMLButtonElement>(".attr-input-language button");
        expect(button?.disabled).toBe(true);
    });

    it("shows an inherited attribute without a way to change it", async () => {
        const owner = buildNote({ title: "Owner" });
        const attribute: Attribute =
            { type: "label", name: "author", value: "Ada", noteId: owner.noteId };
        const inherited = await renderForm(attribute, { isOwned: false });
        await vi.waitFor(() => {
            expect(inherited.container.querySelector(".attr-is-owned-by a")?.textContent)
                .toBe("Owner");
        });
        expect(fieldOf(inherited.container, ".attr-input-name").readOnly).toBe(true);
        expect(fieldOf(inherited.container, ".attr-input-value").readOnly).toBe(true);
        expect(inherited.container.querySelector(".attr-delete-button")).toBeNull();

        const owned = await renderForm(attribute);
        expect(owned.container.querySelector(".attr-is-owned-by")).toBeNull();
        expect(fieldOf(owned.container, ".attr-input-name").readOnly).toBe(false);
        await click(owned.container, ".attr-save-changes-and-close-button");
        expect(owned.onSaveAndClose).toHaveBeenCalledOnce();
        await click(owned.container, ".attr-delete-button");
        expect(owned.onDelete).toHaveBeenCalledOnce();
        await click(owned.container, ".close-attr-detail-button");
        expect(owned.onCancel).toHaveBeenCalledOnce();
    });
});

describe("the notes with the same attribute", () => {
    it("counts the other notes and lists them, without the current one", async () => {
        const root = buildNote({
            id: "root", title: "Root", children: [ { title: "Current" }, { title: "Other" } ]
        });
        const [ current, other ] = root.children;
        related = {
            results: [ current, other ]
                .map((noteId) => ({ noteId, notePathArray: [ "root", noteId ] })),
            count: 7
        };
        const attribute: Attribute = { type: "relation", name: "author", value: other };
        const { container } = await renderForm(attribute, {}, current);
        expect(post).toHaveBeenCalledExactlyOnceWith("search-related", attribute);
        await vi.waitFor(() => {
            expect(badgeOf(container)?.textContent)
                .toContain("attribute_detail.other_notes_count count=6");
        });

        await act(async () => container
            .querySelector<HTMLElement>(".related-notes-badge")?.click());
        const items = await vi.waitFor(() => {
            const found = menuItems();
            expect(found).toHaveLength(2);
            expect(found[0].textContent).toContain("Other");
            return found;
        });
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        await act(async () => items[1].click());
        expect(triggerCommand)
            .toHaveBeenCalledExactlyOnceWith("searchNotes", { searchString: "~author" });
    });
});

describe("the attribute popup", () => {
    it("cancels on Escape and saves on Ctrl+Enter, returning the focus", async () => {
        const before = document.createElement("input");
        document.body.append(before);
        before.focus();
        const onCancel = vi.fn();
        const onSaveAndClose = vi.fn();
        const openPopup = async () => {
            const attribute: Attribute = { type: "label", name: "author", value: "" };
            const container = renderInto(
                <ParentComponent.Provider value={new Component()}>
                    <AttributeDetail
                        opts={optsOf(attribute, { focus: "name" })}
                        onDismiss={() => {}}
                        onCancel={onCancel}
                        onSaveAndClose={onSaveAndClose}
                    />
                </ParentComponent.Provider>
            );
            const field = fieldOf(container, ".attr-input-name");
            await vi.waitFor(() => expect(document.activeElement).toBe(field));
            // The name is selected, so typing replaces it.
            expect([ field.selectionStart, field.selectionEnd ]).toEqual([ 0, "author".length ]);
            return (init: KeyboardEventInit) => act(async () => {
                field.dispatchEvent(
                    new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
            });
        };
        let press = await openPopup();

        await press({ key: "Escape", isComposing: true });
        await press({ key: "Enter" });
        expect(onCancel).not.toHaveBeenCalled();
        expect(onSaveAndClose).not.toHaveBeenCalled();

        await press({ key: "Enter", ctrlKey: true });
        expect(onSaveAndClose).toHaveBeenCalledOnce();
        expect(document.activeElement).toBe(before);

        press = await openPopup();
        await press({ key: "Escape" });
        expect(onCancel).toHaveBeenCalledOnce();
        expect(document.activeElement).toBe(before);
        before.remove();
    });

    it("runs the commands of its host for each way to leave it", async () => {
        const { widget, commands, attribute, kept } = await showWidget();
        await type(widget, ".attr-input-name", "writer");
        expect(commands.splice(0)).toEqual(
            [ [ "updateAttributeList", { attributes: [ kept, attribute ] } ] ]);
        await click(widget, ".close-attr-detail-button");
        expect(commands).toEqual([ [ "reloadAttributes" ] ]);
        await vi.waitFor(() => expect(widget.querySelector(".attr-detail")).toBeNull());

        const saved = await showWidget();
        await click(saved.widget, ".attr-save-changes-and-close-button");
        expect(saved.commands).toEqual([ [ "saveAttributes" ] ]);
        await vi.waitFor(() => expect(saved.widget.querySelector(".attr-detail")).toBeNull());

        const deleted = await showWidget();
        await click(deleted.widget, ".attr-delete-button");
        expect(deleted.commands).toEqual([
            [ "updateAttributeList", { attributes: [ deleted.kept ] } ], [ "saveAttributes" ]
        ]);
        await vi.waitFor(() => expect(deleted.widget.querySelector(".attr-detail")).toBeNull());
    });

    it("closes when the note is switched or there is no attribute to show", async () => {
        const first = await showWidget();
        await act(async () => first.detail.noteSwitched());
        expect(first.widget.querySelector(".attr-detail")).toBeNull();

        const second = await showWidget();
        await act(async () => second.detail.showAttributeDetail(
            { isOwned: true, x: 0 } as unknown as AttributeDetailOpts));
        expect(second.widget.querySelector(".attr-detail")).toBeNull();
    });

    async function showWidget() {
        const commands: unknown[][] = [];
        const host = new Component();
        host.triggerCommand = ((...command: unknown[]) => {
            commands.push(command.filter((part) => part !== undefined));
        }) as typeof host.triggerCommand;
        const detail = new AttributeDetailWidget();
        host.child(detail);
        const [ widget ] = detail.render();
        document.body.append(widget);
        const kept: Attribute = { type: "label", name: "kept", value: "" };
        const attribute: Attribute = { type: "label", name: "author", value: "" };
        await act(async () => detail.showAttributeDetail(
            optsOf(attribute, { allAttributes: [ kept, attribute ] })));
        expect(widget.querySelector(".attr-detail")).not.toBeNull();
        mounted.push(() => {
            act(() => detail.cleanup());
            widget.remove();
        });
        return { widget, commands, detail, attribute, kept };
    }

    const mounted: (() => void)[] = [];
    afterEach(() => {
        for (const unmount of mounted.splice(0)) unmount();
    });
});

function optsOf(attribute: Attribute, overrides: Partial<AttributeDetailOpts> = {}) {
    return { attribute, isOwned: true, x: 0, ...overrides } satisfies AttributeDetailOpts;
}

async function renderForm(
    attribute: Attribute, overrides: Partial<AttributeDetailOpts> = {}, currentNoteId?: string
) {
    const callbacks = {
        onAttributesChanged: vi.fn<(attributes: Attribute[]) => void>(),
        onCancel: vi.fn(), onDelete: vi.fn(), onSaveAndClose: vi.fn()
    };
    const other: Attribute = { type: "label", name: "other", value: "" };
    const lookups = post.mock.calls.length;
    const container = renderInto(
        <ParentComponent.Provider value={new Component()}>
            <AttributeForm
                opts={optsOf(attribute, { allAttributes: [ other, attribute ], ...overrides })}
                attrType={getAttrType(attribute)}
                currentNoteId={currentNoteId}
                {...callbacks}
            />
        </ParentComponent.Provider>
    );
    // The lookup of the notes with the attribute starts in an effect.
    await vi.waitFor(() => expect(post.mock.calls.length).toBeGreaterThan(lookups));
    await act(async () => {});
    return { container, ...callbacks };
}

function fieldOf(container: Element, selector: string) {
    const field = container.querySelector<HTMLInputElement>(`input${selector}, ${selector} input`);
    if (!field) throw new Error(`The form has no ${selector}.`);
    return field;
}

async function type(container: Element, selector: string, value: string) {
    const field = fieldOf(container, selector);
    field.value = value;
    await act(async () => {
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

async function click(container: Element, selector: string) {
    const element = container.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`The form has no ${selector}.`);
    await act(async () => element.click());
}

async function toggle(container: Element, name: string) {
    const field = container.querySelector(`input[type="checkbox"][id^="${name}"]`);
    if (!field) throw new Error(`The form has no toggle ${name}.`);
    await act(async () => {
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

async function pickType(container: Element, title: string) {
    await pickFrom(container, ".attr-input-label-type", title);
}

async function pickLanguage(container: Element, name: string) {
    await pickFrom(container, ".attr-input-language", name);
}

function languageOf(container: Element) {
    return container.querySelector(".attr-input-language button")?.textContent?.trim();
}

/** Picks an item of a dropdown by its title. */
async function pickFrom(container: Element, dropdown: string, title: string) {
    await click(container, `${dropdown} button`);
    const item = await vi.waitFor(() => {
        const found = menuItems().find((entry) => entry.textContent?.includes(title));
        if (!found) throw new Error(`The menu has no ${title}.`);
        return found;
    });
    await act(async () => item.click());
}

function menuItems() {
    return [ ...document.querySelectorAll<HTMLElement>(".dropdown-menu .dropdown-item") ];
}

function badgeOf(container: Element) {
    return container.querySelector(".related-notes-badge");
}
