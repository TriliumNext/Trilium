import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// i18next is never initialised under test, so `t` echoes the key it is given.
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));

import FileDropZone from "./FileDropZone";

describe("FileDropZone", () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    const zone = () => container.querySelector(".file-drop-zone") as HTMLElement;
    const filenames = () => Array.from(container.querySelectorAll(".file-drop-zone-filename")).map((el) => el.textContent);

    it("notifies a null selection on mount", async () => {
        const onChange = vi.fn();
        await act(async () => render(<FileDropZone onChange={onChange} />, container));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith(null);
    });

    it("invites to browse only where files cannot be dropped, for one or several", async () => {
        const initialDevice = window.glob.device;
        const prompts = new Set<string | null | undefined>();
        try {
            for (const device of [ "mobile", "desktop" ] as const) {
                window.glob.device = device;
                for (const multiple of [ false, true ]) {
                    await act(async () => render(
                        <FileDropZone onChange={vi.fn()} multiple={multiple} />, container));
                    prompts.add(container.querySelector(".file-drop-zone-prompt")?.textContent);
                }
            }
        } finally {
            window.glob.device = initialDevice;
        }
        expect(prompts.size).toBe(4);
    });

    it("forwards multiple and accept to the underlying file input", async () => {
        await act(async () => render(<FileDropZone onChange={vi.fn()} multiple accept=".zip" />, container));
        const input = container.querySelector("input[type=file]") as HTMLInputElement;
        expect(input.multiple).toBe(true);
        expect(input.getAttribute("accept")).toBe(".zip");
    });

    describe("displayNames (external selection)", () => {
        it("shows externally-provided names and marks the zone as having files", async () => {
            await act(async () => render(<FileDropZone onChange={vi.fn()} displayNames={["Vault.zip"]} />, container));
            expect(filenames()).toEqual(["Vault.zip"]);
            expect(zone().className).toContain("has-files");
        });

        it("lists every external name when several are provided", async () => {
            await act(async () => render(<FileDropZone onChange={vi.fn()} displayNames={["a.zip", "b.zip"]} />, container));
            expect(filenames()).toEqual(["a.zip", "b.zip"]);
        });

        it("shows no selection when there is neither an external nor an internal one", async () => {
            await act(async () => render(<FileDropZone onChange={vi.fn()} />, container));
            expect(filenames()).toEqual([]);
            expect(zone().className).not.toContain("has-files");
        });
    });

    const removeButtons = () => Array.from(container.querySelectorAll<HTMLButtonElement>(".file-drop-zone-files .file-drop-zone-remove"));
    const click = (button: HTMLButtonElement) => act(async () => {
        button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    /** Simulates picking `files` through the in-page input. */
    const pickInternal = (files: File[]) => {
        const input = container.querySelector("input[type=file]") as HTMLInputElement;
        Object.defineProperty(input, "files", { value: files, configurable: true });
        return act(async () => {
            input.dispatchEvent(new Event("change", { bubbles: true }));
        });
    };
    const mustFind = <T,>(element: T | null | undefined, what: string): T => {
        if (!element) {
            throw new Error(`${what} not rendered`);
        }
        return element;
    };

    describe("per-file remove buttons", () => {
        it("reports null for a file dialog closed without a file", async () => {
            const onChange = vi.fn();
            await act(async () => render(<FileDropZone onChange={onChange} />, container));
            await pickInternal([ new File([ "a" ], "a.zip"), new File([ "b" ], "b.zip") ]);
            expect(filenames()).toEqual([ "a.zip" ]);
            await pickInternal([]);
            expect(onChange).toHaveBeenLastCalledWith(null);
            expect(filenames()).toEqual([]);
        });

        it("removes one internal file and reports the remaining selection, null once empty", async () => {
            const onChange = vi.fn();
            await act(async () => render(<FileDropZone onChange={onChange} multiple />, container));
            const [fileA, fileB] = [new File(["a"], "a.zip"), new File(["b"], "b.zip")];
            await pickInternal([fileA, fileB]);

            // Picking the removed file again must fire a change event.
            const clear = vi.fn();
            Object.defineProperty(container.querySelector("input[type=file]"), "value", {
                set: clear, configurable: true
            });
            await click(mustFind(removeButtons()[0], "first remove button"));
            expect(clear).toHaveBeenCalledExactlyOnceWith("");
            expect(filenames()).toEqual(["b.zip"]);
            expect(onChange).toHaveBeenLastCalledWith([fileB]);

            await click(mustFind(removeButtons()[0], "remaining remove button"));
            expect(filenames()).toEqual([]);
            expect(onChange).toHaveBeenLastCalledWith(null);
        });

        it("delegates removal of an external entry to onRemove with its index", async () => {
            const onChange = vi.fn();
            const onRemove = vi.fn();
            const onBrowse = vi.fn();
            await act(async () => render(
                <FileDropZone onChange={onChange} onRemove={onRemove} onBrowse={onBrowse} displayNames={["a.zip", "b.zip"]} />,
                container
            ));
            onChange.mockClear(); // drop the mount-time reset call

            await click(mustFind(removeButtons()[1], "second remove button"));

            expect(onRemove).toHaveBeenCalledWith(1);
            // The external selection is the caller's — onChange only reports the internal one.
            expect(onChange).not.toHaveBeenCalled();
            // The click must not bubble to the label and reopen the browse dialog.
            expect(onBrowse).not.toHaveBeenCalled();
        });
    });

    describe("drag and drop", () => {
        const [ fileA, fileB ] = [ new File([ "a" ], "a.zip"), new File([ "b" ], "b.zip") ];

        /** Dispatches a drag event, which happy-dom has no class for, with the files it carries. */
        async function drag(type: string, files: File[] = [], target: Element = zone()) {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, "dataTransfer", { value: { files } });
            await act(async () => { target.dispatchEvent(event); });
            return event;
        }

        it("is highlighted until the drag leaves the zone, not only one of its children",
            async () => {
            await act(async () => render(<FileDropZone onChange={vi.fn()} />, container));
            const child = mustFind(container.querySelector(".file-drop-zone-prompt"), "prompt");
            const isDragging = () => zone().classList.contains("dragging");

            expect((await drag("dragenter")).defaultPrevented).toBe(true);
            expect((await drag("dragover")).defaultPrevented).toBe(true);
            await drag("dragenter", [], child);
            await drag("dragleave");
            expect(isDragging()).toBe(true);
            await drag("dragleave", [], child);
            expect(isDragging()).toBe(false);
        });

        it("selects the dropped files, only the first one unless it takes several", async () => {
            for (const multiple of [ true, false ]) {
                const onChange = vi.fn();
                await act(async () => render(
                    <FileDropZone key={String(multiple)} onChange={onChange} multiple={multiple} />,
                    container
                ));
                onChange.mockClear();

                await drag("dragenter");
                await drag("drop");
                expect(onChange).not.toHaveBeenCalled();
                expect(zone().classList.contains("dragging")).toBe(false);
                // The next drag counts from the start again.
                await drag("dragenter");
                expect(zone().classList.contains("dragging")).toBe(true);
                await drag("dragleave");
                expect(zone().classList.contains("dragging")).toBe(false);

                await drag("drop", [ fileA, fileB ]);
                expect(onChange.mock.calls)
                    .toEqual([ [ multiple ? [ fileA, fileB ] : [ fileA ] ] ]);
                expect(filenames()).toEqual(multiple ? [ "a.zip", "b.zip" ] : [ "a.zip" ]);
            }
        });

        it("selects nothing that the native import takes, and the files that it declines",
            async () => {
            const onChange = vi.fn();
            const onNativeDrop = vi.fn(async (files: File[]) => files.includes(fileA));
            await act(async () => render(
                <FileDropZone onChange={onChange} onNativeDrop={onNativeDrop} />, container));
            onChange.mockClear();

            await drag("drop", [ fileA ]);
            expect(onNativeDrop).toHaveBeenCalledWith([ fileA ]);
            expect(onChange).not.toHaveBeenCalled();
            expect(filenames()).toEqual([]);

            await drag("drop", [ fileB ]);
            expect(onChange).toHaveBeenCalledExactlyOnceWith([ fileB ]);
        });
    });

    describe("onBrowse override", () => {
        it("calls the override and prevents the in-page file input from opening", async () => {
            const onBrowse = vi.fn();
            await act(async () => render(<FileDropZone onChange={vi.fn()} onBrowse={onBrowse} />, container));

            const click = new MouseEvent("click", { bubbles: true, cancelable: true });
            await act(async () => {
                zone().dispatchEvent(click);
            });

            expect(onBrowse).toHaveBeenCalledTimes(1);
            expect(click.defaultPrevented).toBe(true);
        });

        it("does not intercept the click when no override is provided", async () => {
            await act(async () => render(<FileDropZone onChange={vi.fn()} />, container));
            const click = new MouseEvent("click", { bubbles: true, cancelable: true });
            await act(async () => {
                zone().dispatchEvent(click);
            });
            // Without an override the label keeps its default behaviour (opening the native input).
            expect(click.defaultPrevented).toBe(false);
        });
    });
});
