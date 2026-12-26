import type { RefObject } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/i18n")>()),
    t: (key: string, params?: { count?: number }) => `${key}|${params?.count ?? ""}`
}));

import toast from "../../../services/toast";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { type DragData, useCollectionTreeDrag, useFileDrop } from "./drag";

/** Dispatches a drag event, which happy-dom has no class for, with what the drag carries. */
function drag(target: EventTarget, type: string, dataTransfer?: Partial<DataTransfer>) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
    act(() => { target.dispatchEvent(event); });
    return event;
}

function hostOf(container: HTMLElement) {
    const host = container.querySelector<HTMLElement>(".host");
    if (!host) throw new Error("The host is not rendered");
    return host;
}

describe("useCollectionTreeDrag", () => {
    const showPersistent = vi.spyOn(toast, "showPersistent");
    const closePersistent = vi.spyOn(toast, "closePersistent");
    const showMessage = vi.spyOn(toast, "showMessage");

    beforeEach(() => {
        for (const spy of [ showPersistent, closePersistent, showMessage ]) {
            spy.mockReset();
        }
    });

    function renderHost(
        options: Omit<Parameters<typeof useCollectionTreeDrag>[1], "callback">,
        callback: (data: DragData[]) => string[]
    ) {
        function Host() {
            const ref = useRef<HTMLDivElement>(null);
            useCollectionTreeDrag(ref, { ...options, callback });
            return <div className="host" ref={ref} />;
        }
        let container = document.body;
        act(() => { container = renderInto(<Host />); });
        return hostOf(container);
    }

    const carrying = (data: unknown) => ({
        getData: (type: string) => (type === "text" ? JSON.stringify(data) : "")
    });
    const dragged: DragData[] = [ { noteId: "a", branchId: "root_a", title: "A" } ];

    it("hands over the dropped notes, and nothing for a drop without any", () => {
        const callback = vi.fn(() => []);
        const host = renderHost({ dragEnabled: true, includeArchived: true }, callback);

        drag(host, "dragenter");
        expect(showPersistent).not.toHaveBeenCalled();
        expect(drag(host, "dragover").defaultPrevented).toBe(true);

        const event = drag(host, "drop", carrying(dragged));
        expect(callback.mock.calls).toEqual([ [ dragged, event ] ]);

        drag(host, "drop", carrying([]));
        drag(host, "drop", { getData: () => "" });
        expect(callback).toHaveBeenCalledOnce();
    });

    it("says that a locked collection takes no notes while the drag is over it", () => {
        const callback = vi.fn(() => []);
        const host = renderHost({ dragEnabled: false, includeArchived: true }, callback);

        drag(host, "dragenter");
        expect(showPersistent).toHaveBeenCalledWith(expect.objectContaining({
            id: "drag-not-enabled", title: "book.drag_locked_title|"
        }));
        drag(host, "dragleave");
        expect(closePersistent.mock.calls).toEqual([ [ "drag-not-enabled" ] ]);

        drag(host, "drop", carrying(dragged));
        expect(closePersistent).toHaveBeenCalledTimes(2);
        expect(callback).not.toHaveBeenCalled();
    });

    it("counts the archived notes among the added ones where the collection hides them",
        async () => {
        buildNote({ id: "old1", title: "Old", "#archived": "" });
        buildNote({ id: "old2", title: "Older", "#archived": "" });
        buildNote({ id: "fresh", title: "Fresh" });
        const drop = async (includeArchived: boolean, addedNoteIds: string[]) => {
            const host = renderHost({ dragEnabled: true, includeArchived }, () => addedNoteIds);
            drag(host, "drop", carrying(dragged));
            await act(async () => { await Promise.resolve(); });
        };

        await drop(true, [ "old1" ]);
        await drop(false, []);
        await drop(false, [ "fresh" ]);
        expect(showMessage).not.toHaveBeenCalled();

        await drop(false, [ "old1", "fresh", "old2" ]);
        await vi.waitFor(() => expect(showMessage).toHaveBeenCalledOnce());
        expect(showMessage.mock.calls[0][0]).toBe("book.archived_notes_hidden|2");
    });
});

describe("useFileDrop", () => {
    const onDrop = vi.fn();
    const file = new File([ "x" ], "x.png");
    const files = { types: [ "Files" ], files: [ file ] as unknown as FileList };

    afterEach(() => {
        onDrop.mockReset();
    });

    function FileHost({ containerRef }: { containerRef: RefObject<HTMLDivElement | null> }) {
        const isOver = useFileDrop(containerRef, onDrop);
        return <div className="host" ref={containerRef} data-over={isOver}><p /></div>;
    }

    function renderHost() {
        let container = document.body;
        act(() => { container = renderInto(<FileHost containerRef={{ current: null }} />); });
        const host = hostOf(container);
        return { host, isOver: () => host.dataset.over === "true" };
    }

    it("stays marked while files move between its children, and hands them over on the drop",
        () => {
        const { host, isOver } = renderHost();
        const child = host.querySelector("p") ?? host;

        expect(drag(host, "dragenter", files).defaultPrevented).toBe(true);
        drag(child, "dragenter", files);
        drag(host, "dragleave", files);
        expect(isOver()).toBe(true);
        drag(child, "dragleave", files);
        expect(isOver()).toBe(false);

        const transfer = { ...files, dropEffect: "none" as DataTransfer["dropEffect"] };
        drag(host, "dragenter", transfer);
        expect(drag(host, "dragover", transfer).defaultPrevented).toBe(true);
        expect(transfer.dropEffect).toBe("copy");
        expect(drag(host, "drop", transfer).defaultPrevented).toBe(true);
        expect(isOver()).toBe(false);
        expect(onDrop.mock.calls).toEqual([ [ [ file ] ] ]);

        // The drop ends the drag, so the next one is counted from the start.
        drag(host, "dragenter", files);
        drag(host, "dragleave", files);
        expect(isOver()).toBe(false);
    });

    it("ignores a drag of text, one that starts in the page, and a drop with no file", () => {
        const { host, isOver } = renderHost();
        const isIgnored = (transfer: Partial<DataTransfer>) => {
            const events = [ "dragenter", "dragover", "dragleave", "drop" ].map((type) => {
                const event = drag(host, type, transfer);
                expect(isOver(), type).toBe(false);
                return event;
            });
            return events.every((event) => !event.defaultPrevented);
        };

        expect(isIgnored({ types: [ "text/plain" ] })).toBe(true);
        drag(host, "dragstart");
        expect(isIgnored(files)).toBe(true);
        expect(onDrop).not.toHaveBeenCalled();

        // The drop above ended the drag of the page, so the next one comes from outside again.
        drag(host, "drop", { types: [ "Files" ] });
        expect(onDrop).not.toHaveBeenCalled();
        drag(host, "drop", files);
        expect(onDrop).toHaveBeenCalledOnce();

        drag(host, "dragstart");
        drag(host, "dragend");
        drag(host, "drop", files);
        expect(onDrop).toHaveBeenCalledTimes(2);
    });
});
