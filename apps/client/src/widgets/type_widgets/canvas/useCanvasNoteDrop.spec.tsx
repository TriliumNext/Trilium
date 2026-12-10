import { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { type RefObject, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import useCanvasNoteDrop from "./useCanvasNoteDrop";

const viewportCoordsToSceneCoords = vi.fn(() => ({ x: 100, y: 200 }));

vi.mock("@excalidraw/excalidraw", () => ({
    viewportCoordsToSceneCoords: () => viewportCoordsToSceneCoords()
}));

/** What `createNoteElements()` creates, which `note_elements.spec.ts` covers. */
const added = vi.hoisted(() => ({ elements: [ { id: "el0" } ], files: [] }));
const createNoteElements = vi.hoisted(() => vi.fn(async () => added));
const addNoteElements = vi.hoisted(() => vi.fn());
vi.mock("./note_elements", () => ({
    createNoteElements, addNoteElements, getMaxImageSize: () => ({ width: 640, height: 320 })
}));

type Handlers = ReturnType<typeof useCanvasNoteDrop>;

let handlers: Handlers | undefined;

function Probe({ apiRef, isReadOnly, noteId }: {
    apiRef: RefObject<ExcalidrawImperativeAPI | null>;
    isReadOnly: boolean;
    noteId?: string;
}) {
    handlers = useCanvasNoteDrop(apiRef, isReadOnly, noteId);
    return null;
}

describe("useCanvasNoteDrop", () => {
    let container: HTMLElement;
    let sceneElements: unknown[];
    let api: ExcalidrawImperativeAPI;
    let updateScene: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        viewportCoordsToSceneCoords.mockClear();
        createNoteElements.mockClear();
        addNoteElements.mockClear();
        sceneElements = [{ id: "existing" }];
        updateScene = vi.fn();
        api = {
            getAppState: vi.fn(() => ({})),
            getSceneElements: vi.fn(() => sceneElements),
            updateScene
        } as unknown as ExcalidrawImperativeAPI;
        handlers = undefined;
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    async function mountHook(
        isReadOnly: boolean,
        apiRef?: RefObject<ExcalidrawImperativeAPI | null>,
        noteId?: string
    ) {
        const ref = apiRef ?? ({ current: api } as RefObject<ExcalidrawImperativeAPI | null>);
        await act(async () => {
            render(<Probe apiRef={ref} isReadOnly={isReadOnly} noteId={noteId} />, container);
        });
    }

    function dragEvent(overrides: Partial<{ types: string[]; payload: string | undefined }> = {}) {
        const { types = ["text/plain"], payload } = overrides;
        return {
            clientX: 10,
            clientY: 20,
            dataTransfer: {
                types,
                getData: vi.fn(() => payload)
            },
            preventDefault: vi.fn(),
            stopPropagation: vi.fn()
        };
    }

    describe("onDragOverCapture", () => {
        it("accepts the drop (preventDefault + stopPropagation) when a text/plain drag is editable", async () => {
            await mountHook(false);
            const e = dragEvent();
            handlers?.onDragOverCapture(e as never);
            expect(e.preventDefault).toHaveBeenCalled();
            expect(e.stopPropagation).toHaveBeenCalled();
        });

        it("ignores the drag when read-only", async () => {
            await mountHook(true);
            const e = dragEvent();
            handlers?.onDragOverCapture(e as never);
            expect(e.preventDefault).not.toHaveBeenCalled();
        });

        it("ignores a drag that does not carry text/plain", async () => {
            await mountHook(false);
            const e = dragEvent({ types: ["Files"] });
            handlers?.onDragOverCapture(e as never);
            expect(e.preventDefault).not.toHaveBeenCalled();
        });
    });

    describe("onDropCapture", () => {
        it("adds the dropped notes at the drop point, while the drawing is shown", async () => {
            await mountHook(false);
            const e = dragEvent({ payload: JSON.stringify([{ noteId: "aaa" }, { noteId: "bbb" }]) });
            handlers?.onDropCapture(e as never);

            expect(e.preventDefault).toHaveBeenCalled();
            expect(e.stopPropagation).toHaveBeenCalled();
            expect(createNoteElements).toHaveBeenCalledExactlyOnceWith(
                [ "aaa", "bbb" ], 100, 200, { width: 640, height: 320 }
            );
            await vi.waitFor(() => {
                expect(addNoteElements).toHaveBeenCalledExactlyOnceWith(api, added);
            });
        });

        it("adds nothing once the drawing is gone, as the notes load", async () => {
            const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;
            await mountHook(false, apiRef);
            const e = dragEvent({ payload: JSON.stringify([{ noteId: "aaa" }]) });
            handlers?.onDropCapture(e as never);
            apiRef.current = null;
            await Promise.resolve();
            await Promise.resolve();
            expect(addNoteElements).not.toHaveBeenCalled();
        });

        it("adds nothing once the editor shows another note, as the notes load", async () => {
            const apiRef = { current: api } as RefObject<ExcalidrawImperativeAPI | null>;
            let resolve: (value: typeof added) => void = () => {};
            createNoteElements.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
            await mountHook(false, apiRef, "canvasA");
            const e = dragEvent({ payload: JSON.stringify([{ noteId: "aaa" }]) });
            handlers?.onDropCapture(e as never);
            expect(createNoteElements).toHaveBeenCalledOnce();

            await mountHook(false, apiRef, "canvasB");
            await act(async () => resolve(added));
            expect(addNoteElements).not.toHaveBeenCalled();
        });

        it("does nothing when read-only", async () => {
            await mountHook(true);
            const e = dragEvent({ payload: JSON.stringify([{ noteId: "aaa" }]) });
            handlers?.onDropCapture(e as never);
            expect(e.preventDefault).not.toHaveBeenCalled();
            expect(updateScene).not.toHaveBeenCalled();
        });

        it("does nothing when the Excalidraw API is not ready", async () => {
            await mountHook(false, { current: null } as RefObject<ExcalidrawImperativeAPI | null>);
            const e = dragEvent({ payload: JSON.stringify([{ noteId: "aaa" }]) });
            handlers?.onDropCapture(e as never);
            expect(e.preventDefault).not.toHaveBeenCalled();
        });

        it("ignores a drop whose payload contains no usable note IDs", async () => {
            await mountHook(false);
            const e = dragEvent({ payload: JSON.stringify([{ notANoteId: true }]) });
            handlers?.onDropCapture(e as never);
            expect(e.preventDefault).not.toHaveBeenCalled();
            expect(updateScene).not.toHaveBeenCalled();
        });
    });

    describe("dropped-payload parsing", () => {
        // Drives parseDroppedNoteIds through onDropCapture: a payload is "usable" only if it parses
        // to an array whose entries carry a string noteId. Creating elements is the proxy for that.
        const cases: Array<{ name: string; payload: string | undefined; usable: boolean }> = [
            { name: "missing payload", payload: undefined, usable: false },
            { name: "non-array JSON", payload: JSON.stringify({ noteId: "aaa" }), usable: false },
            { name: "entries without a string noteId", payload: JSON.stringify([{ noteId: 5 }, null]), usable: false },
            { name: "invalid JSON", payload: "{not json", usable: false },
            { name: "valid note entries", payload: JSON.stringify([{ noteId: "aaa" }]), usable: true }
        ];

        for (const { name, payload, usable } of cases) {
            it(`${usable ? "accepts" : "rejects"} ${name}`, async () => {
                await mountHook(false);
                const e = dragEvent({ payload });
                handlers?.onDropCapture(e as never);
                expect(createNoteElements.mock.calls.length).toBe(usable ? 1 : 0);
            });
        }
    });
});
