import type {
    ExcalidrawImperativeAPI, ExcalidrawInitialDataState, LibraryItem
} from "@excalidraw/excalidraw/types";
import type {
    CanvasLibraryFile, SavedAttachmentBase, SavedAttachmentRow, SaveNoteDataRequest
} from "@triliumnext/commons";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import LoadResults from "../../../services/load_results";
import server from "../../../services/server";
import toast, { type ToastOptionsWithRequiredId } from "../../../services/toast";
import { buildNote } from "../../../test/easy-froca";
import { ParentComponent } from "../../react/react_utils";

/*
 * Two canvases, their libraries and the library files go through random orders of events: slow,
 * failed and lost answers, late messages, imports, removals, note switches, and another page that
 * changes the same notes. After each event, the page is compared with what the canvases own, what
 * the server has saved and what the files hold.
 *
 * A failure prints its seed and its events. These variables run other orders, or more of them:
 *   RANDOM_SEED  the first seed      RANDOM_RUNS  the number of seeds
 */
const FIRST_SEED = Number(process.env.RANDOM_SEED ?? 1);
const RUN_COUNT = Number(process.env.RANDOM_RUNS ?? 200);

const ws = vi.hoisted(() => ({
    handlers: [] as ((message: unknown) => void)[],
    reconnect: () => {},
    /** Waits until the page has heard of its own saves. */
    waitForSaves: async () => {}
}));
vi.mock("../../../services/ws", () => {
    const subscribeToMessages = (handler: (message: unknown) => void) => ws.handlers.push(handler);
    const subscribeToReconnect = (listener: () => void) => {
        ws.reconnect = listener;
    };
    const waitForMaxKnownEntityChangeId = () => ws.waitForSaves();
    return {
        default: { subscribeToMessages, waitForMaxKnownEntityChangeId },
        subscribeToMessages, subscribeToReconnect
    };
});
vi.mock("@excalidraw/excalidraw", () => ({
    loadLibraryFromBlob: async (blob: Blob) => restoreItems(JSON.parse(await blob.text())),
    restoreLibraryItems: (items: Item[]) => restoreItems(items),
    useI18n: () => ({ t: (key: string) => key, langCode: "en" }),
    getSceneVersion: (elements: { version: number }[]) =>
        elements.reduce((sum, { version }) => sum + version, 0),
    restoreElements: (elements: object[]) => elements,
    CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY", NEVER: "NEVER", EVENTUALLY: "EVENTUALLY" }
}));
vi.mock("./picture_schedule", () => ({
    schedulePicture: () => {}, watchPictures: () => () => false
}));
/** Called when a canvas shows `items`, which it has read, of the next note or of the same. */
const onLibraryShown = vi.hoisted(() => ({
    call: (_api: unknown, _items: unknown[], _isNextNote: boolean) => {}
}));
vi.mock("./LibraryFiles", async (importOriginal) => {
    const original = await importOriginal<typeof import("./LibraryFiles")>();
    return {
        ...original,
        showNoteLibrary: (api: ExcalidrawImperativeAPI, items: LibraryItem[]) => {
            const shown = original.showNoteLibrary(api, items);
            onLibraryShown.call(api, items, true);
            return shown;
        },
        refreshNoteLibrary: (
            api: ExcalidrawImperativeAPI,
            getItems: (ownItems: LibraryItem[]) => LibraryItem[] | null
        ) => original.refreshNoteLibrary(api, (ownItems) => {
            const items = getItems(ownItems);
            if (items) onLibraryShown.call(api, items, false);
            return items;
        })
    };
});
const { default: LibraryFiles, followLibrary, getOwnItems } = await import("./LibraryFiles");
const { default: useCanvasPersistence } = await import("./persistence");

const TITLE = `keeps the libraries of canvases right in ${RUN_COUNT} random orders of events`;
it(TITLE, { timeout: 600_000 }, async () => {
    vi.stubGlobal("logError", () => {});
    vi.stubGlobal("logInfo", () => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    let failure = "";
    for (let seed = FIRST_SEED; seed < FIRST_SEED + RUN_COUNT && !failure; seed++) {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout", "Date" ] });
        try {
            await new Simulation(seed).run();
        } catch (e) {
            failure = e instanceof Error ? e.message : String(e);
        }
    }
    vi.useRealTimers();
    expect(failure).toBe("");
});

/** The events, with how often they happen. The user acts once the page has settled. */
const EVENTS = {
    createFile: { weight: 6 },
    replaceFile: { weight: 8 },
    turnFile: { weight: 6 },
    renameFile: { weight: 4 },
    deleteFile: { weight: 2 },
    deliverMessage: { weight: 18 },
    changeConnection: { weight: 1 },
    makeList: { weight: 8 },
    makeListTooEarly: { weight: 6 },
    answerRequest: { weight: 28 },
    passTime: { weight: 16 },
    hearOfSaves: { weight: 4 },
    changeElsewhere: { weight: 6 },
    toggleLibrary: { weight: 8, isUserAction: true },
    movePointer: { weight: 4, isUserAction: true },
    addShape: { weight: 4, isUserAction: true },
    selectItem: { weight: 4, isUserAction: true },
    removeItem: { weight: 6, isUserAction: true },
    resetLibrary: { weight: 1, isUserAction: true },
    exportItem: { weight: 8, isUserAction: true },
    importItem: { weight: 8, isUserAction: true },
    editExportedItem: { weight: 8, isUserAction: true },
    switchNote: { weight: 6, isUserAction: true },
    draw: { weight: 2, isUserAction: true },
    chooseVersion: { weight: 8, isUserAction: true }
} satisfies Record<string, { weight: number; isUserAction?: boolean }>;
type EventName = keyof typeof EVENTS;
const EVENT_NAMES = Object.keys(EVENTS) as EventName[];
const WEIGHTED_EVENTS = EVENT_NAMES.flatMap((name) =>
    Array<EventName>(EVENTS[name].weight).fill(name));

/** The items that files hold, as `<element ID>:<width>`, with an `index` as newer files have. */
const FILE_ITEMS = [
    "box:1:i", "box:2:i", "box:1", "arrow:1:i", "arrow:2", "cloud:1", "cloud:1:i"
] as const;

class Simulation {

    private random: Random;
    private log: RunLog;
    private server: FakeServer;
    /** The messages that are on their way to the page. */
    private messages: FrontendUpdate[] = [];
    private isConnected = true;
    private page = new Page();
    private editors: Editor[] = [];
    /** The editor that the user works in. */
    private focused: Editor;
    private exportedItems: { item: Item; isFileItem: boolean }[] = [];
    /** The open questions which version to keep. */
    private questions = new Map<string, { note: NoteModel; buttons: QuestionButton[] }>();
    /** Whether the page had time to react to the last event. */
    private isSettled = true;
    /** Without the last list, an open library keeps its items until the next change or opening. */
    private hasLastList = true;
    private shownLibraryCount = 0;
    /** What waits until the page has heard of its own saves. */
    private onSavesHeard: (() => void)[] = [];

    constructor(seed: number) {
        this.random = new Random(seed);
        this.log = new RunLog(seed);
        this.server = new FakeServer(this.random, this.log);
        this.editors = [ "A", "B" ].map((name) => new Editor(name, this.page));
        [ this.focused ] = this.editors;
        vi.spyOn(toast, "showPersistent").mockImplementation((options) => this.ask(options));
        vi.spyOn(toast, "closePersistent").mockImplementation((id) => this.closeQuestion(id));
        ws.waitForSaves = async () => {
            const isWaiting = [ ...this.server.notes.values() ].some((note) => note.isOwnUnheard);
            if (isWaiting) await new Promise<void>((resolve) => this.onSavesHeard.push(resolve));
        };
        this.page.onSceneShown = (editor) => this.takeShownScene(editor);
        onLibraryShown.call = (api, items, isNextNote) =>
            this.takeShownLibrary(api, items as Item[], isNextNote);
    }

    async run() {
        for (const editor of this.editors) {
            for (const index of [ 0, 1 ]) {
                editor.notes.push(this.createNote(editor, index));
            }
        }
        for (const editor of this.editors) {
            await this.openEditor(editor);
        }

        for (let step = 5 + this.random.below(41); step > 0; step--) {
            if (this.random.next() < 0.08) await this.checkAfterwards();
            const name = this.random.pick(WEIGHTED_EVENTS) ?? "passTime";
            const isUserAction = "isUserAction" in EVENTS[name];
            if (isUserAction) await this.settleAndCheck();
            await this.checkSelection(this.isSettled && !isUserAction, async () => {
                await act(async () => {
                    await this[name]();
                });
                this.isSettled = this.random.next() < 0.85;
                if (this.isSettled) await this.settleAndCheck();
            });
        }

        await this.checkAfterwards();
        for (const editor of this.editors) {
            await this.checkOffer(editor);
        }
        await this.close();
    }

    // Files and messages

    createFile() {
        const files = [ ...this.server.files.values() ].filter(({ isDeleted }) => !isDeleted);
        const id = `n${this.server.files.size}`;
        const copied = this.random.next() < 0.4 ? this.random.pick(files) : undefined;
        this.server.files.set(id, {
            id, title: `${this.random.pick([ "a", "b", "c" ])}${id}.excalidrawlib`,
            items: copied ? [ ...copied.items ] : this.pickFileItems(),
            isOff: false, isDeleted: false
        });
        this.announceFile(id, "creates");
    }

    replaceFile() {
        const file = this.pickFile();
        if (!file) return;
        file.items = this.random.next() < 0.5
            ? [ this.random.pick(FILE_ITEMS), ...file.items.slice(1) ]
            : this.pickFileItems();
        this.announceFile(file.id, "replaces");
    }

    turnFile() {
        const file = this.pickFile();
        if (file) this.setFileOff(file, !file.isOff);
    }

    renameFile() {
        const file = this.pickFile();
        if (!file) return;
        const [ from, to ] = [ ".excalidrawlib", ".txt" ];
        file.title = file.title.endsWith(to)
            ? file.title.replace(to, from) : file.title.replace(from, to);
        this.announceFile(file.id, "renames");
    }

    deleteFile() {
        const file = this.pickFile();
        if (!file) return;
        file.isDeleted = true;
        // An erased note arrives without its row.
        const isErased = this.random.next() < 0.3;
        this.announceFile(file.id, "deletes",
            isErased ? { entityName: "notes", entityId: file.id } : undefined);
    }

    deliverMessage() {
        const message = this.messages.shift();
        if (!message) return;
        this.log.add(`the page hears of ${message.data.entityChanges[0].entityId}`);
        for (const handler of ws.handlers) {
            handler(message);
        }
    }

    changeConnection() {
        this.isConnected = !this.isConnected;
        this.log.add(this.isConnected ? "the page is connected again" : "the connection is lost");
        if (this.isConnected) {
            ws.reconnect();
        } else {
            this.messages.length = 0;
        }
    }

    private pickFile() {
        const file = this.random.pick([ ...this.server.files.values() ]);
        return file?.isDeleted ? undefined : file;
    }

    private pickFileItems() {
        return Array.from({ length: 1 + this.random.below(3) }, () => this.random.pick(FILE_ITEMS));
    }

    private setFileOff(file: LibraryFileNote, isOff: boolean) {
        file.isOff = isOff;
        this.announceFile(file.id, isOff ? "turns off" : "turns on", {
            entityName: "attributes", entityId: `label of ${file.id}`,
            entity: { noteId: file.id, name: "disabled:canvasLibrary", value: "" }
        });
    }

    private announceFile(id: string, action: string, change?: FakeEntityChange) {
        const file = this.server.files.get(id);
        this.log.add(`somebody ${action} ${id} ${file?.title} ${file?.items}`);
        if (!this.isConnected) return;
        const entity = { noteId: id, type: "file", mime: "", title: file?.title };
        this.messages.push({
            type: "frontend-update",
            data: { entityChanges: [ change ?? { entityName: "notes", entityId: id, entity } ] }
        });
    }

    // Requests and time

    makeList() {
        const request = this.random.pick(this.server.pending.filter(({ prepare }) => prepare));
        if (!request) return;
        this.log.add("the server makes the list");
        request.prepare?.();
    }

    /** A file changes after the server has made the list, and the page hears of that first. */
    makeListTooEarly() {
        const request = this.server.pending.find((other) => other === this.server.lastList);
        if (!request) return;
        this.log.add("the server makes the list");
        request.prepare?.();
        while (this.messages.length) {
            this.deliverMessage();
        }
        const change = this.random.pick([ "renameFile", "deleteFile", "replaceFile" ] as const);
        this[change]();
        this.deliverMessage();
    }

    answerRequest() {
        this.finishRequest(this.random.next() < 0.1 ? "fail" : "ok");
    }

    async passTime() {
        // A timer runs once the promises that are resolved have run.
        await tick();
        const time = this.random.pick([ 300, 1000, 4000 ]);
        this.log.add(`${time} ms pass`);
        vi.advanceTimersByTime(time);
    }

    /** `froca` hears of the saved attachments, and then the canvases do. */
    async hearOfSaves() {
        this.log.add("the page hears of the saves");
        const loadResults = new LoadResults([]);
        for (const note of this.server.notes.values()) {
            const attachment = { ownerId: note.noteId, role: "canvasLibraryItem" };
            for (const componentId of note.unheardWriters) {
                loadResults.addAttachmentRow(attachment as never, componentId);
            }
            if (note.isDrawingUnheard) loadResults.addNoteContent(note.noteId, "another page");
            note.isDrawingUnheard = false;
            note.heardRows = note.rows;
            note.unheardWriters.clear();
        }
        for (const { component } of this.editors) {
            await component.handleEvent("entitiesReloaded", { loadResults });
        }
        for (const resolve of this.onSavesHeard.splice(0)) {
            resolve();
        }
    }

    private finishRequest(answer: Answer) {
        const request = this.random.pick(this.server.pending);
        if (!request) return;
        this.server.pending.splice(this.server.pending.indexOf(request), 1);
        this.log.add(`${request.name}: ${answer}`);
        if (request === this.server.lastList) this.hasLastList = answer === "ok";
        request.finish(answer);
    }

    // The library of the focused editor

    toggleLibrary() {
        const editor = this.random.pick(this.editors);
        if (!editor) return;
        editor.toggle(!editor.isOpen);
        if (editor.isOpen) this.focused = editor;
        this.log.add(`${editor.name} ${editor.isOpen ? "opens" : "closes"} its library`);
    }

    movePointer() {
        this.focused = this.random.pick(this.editors) ?? this.focused;
        this.log.add(`the pointer moves into ${this.focused.name}`);
        this.focused.root.dispatchEvent(new PointerEvent("pointerenter"));
    }

    addShape() {
        const { focused } = this;
        if (!focused.canChange) return;
        const item = buildItem(`shape${nextNumber++}`, 1);
        this.log.add(`${focused.name} adds ${describeItem(item)}`);
        focused.note.owned.push(describeItem(item));
        focused.note.isUntouched = false;
        focused.setItems([ item, ...focused.items ]);
    }

    selectItem() {
        const { focused } = this;
        const item = this.random.pick(focused.items);
        if (!item || !focused.isOpen) return;
        this.log.add(`${focused.name} selects ${describeItem(item)}`);
        if (!focused.selected.delete(item.id)) {
            focused.selected.set(item.id, describeItem(item));
        }
        focused.draw();
    }

    removeItem() {
        const { focused } = this;
        const index = this.random.below(focused.items.length);
        if (focused.items[index] && focused.canChange) {
            this.removeFrom(focused, focused.items[index], index >= focused.note.owned.length);
        }
    }

    resetLibrary() {
        const { focused } = this;
        if (!focused.canChange) return;
        this.log.add(`${focused.name} resets its library`);
        focused.note.owned = [];
        focused.note.isUntouched = false;
        focused.lacksItems = true;
        focused.selected.clear();
        this.page.pictures.clear();
        focused.setItems([]);
    }

    exportItem() {
        const { focused } = this;
        const index = this.random.below(focused.items.length);
        if (!focused.items[index] || !focused.canChange) return;
        const item = structuredClone(focused.items[index]);
        this.log.add(`${focused.name} exports ${describeItem(item)}`);
        this.exportedItems.push({ item, isFileItem: index >= focused.note.owned.length });
    }

    importItem() {
        const exported = this.random.pick(this.exportedItems);
        if (exported && this.focused.canChange && !this.focused.selected.size) {
            this.importInto(this.focused, exported.item);
        }
    }

    /** An item is exported, maybe removed, changed by another program, and imported again. */
    async editExportedItem() {
        const { focused } = this;
        focused.selected.clear();
        const count = this.exportedItems.length;
        this.exportItem();
        if (this.exportedItems.length === count) return;

        const { item, isFileItem } = this.exportedItems[count];
        const change = this.random.pick([ "none", "remove", "turnOff" ]);
        if (change === "remove") this.removeFrom(focused, item, isFileItem);
        if (change === "turnOff") {
            const file = this.pickFile();
            if (file) this.setFileOff(file, true);
        }
        await this.settleAndCheck();
        this.importInto(focused, item);
    }

    private removeFrom({ name, note, items, selected }: Editor, item: Item, isFileItem: boolean) {
        this.log.add(`${name} removes ${describeItem(item)}${isFileItem ? " of a file" : ""}`);
        if (!isFileItem) {
            note.owned.splice(note.owned.indexOf(describeItem(item)), 1);
            note.isUntouched = false;
        }
        // The same item of a file shows again only at the next opening.
        this.focused.lacksItems = true;
        this.page.pictures.delete(item.id);
        selected.clear();
        this.focused.setItems(items.filter(({ id }) => id !== item.id));
    }

    private importInto(editor: Editor, exportedItem: Item) {
        const item = structuredClone(exportedItem);
        const change = this.random.pick([ "nothing", "number", "width", "name" ]);
        const [ element ] = item.elements;
        if (change !== "nothing") element.versionNonce = nextNumber++;
        if (change === "width" || change === "name") element.width = 1 + this.random.below(9);
        if (change === "name") item.name = this.random.pick([ "Wide", "Tall" ]);
        this.log.add(`${editor.name} imports ${describeItem(item)}, changed: ${change}`);
        editor.note.isUntouched = false;
        void editor.api.updateLibrary({ libraryItems: [ item ], merge: true });
    }

    // Notes, drawings and conflicts

    async switchNote() {
        const editor = this.random.pick(this.editors);
        if (!editor || (!editor.isLoaded && this.random.next() < 0.7)) return;
        const index = 1 - editor.noteIndex;
        const note = editor.notes[index];
        // The page has heard of the last save of a note before it opens the note again.
        const isBusy = note.isOwnUnheard || note.hasFailedRequest
            || this.server.pending.some((request) => request.note === note)
            || [ ...this.questions.values() ].some((question) => question.note === note);
        if (isBusy || note.findDifference()) return;
        editor.isLoaded = false;
        editor.noteIndex = index;
        note.reads = [];
        this.log.add(`${editor.name} switches to ${note.name}`);
        await this.mount(editor);
    }

    draw() {
        const editor = this.random.pick(this.editors);
        if (!editor?.isLoaded) return;
        this.log.add(`${editor.name} draws`);
        editor.elements = editor.elements.map((element) =>
            ({ ...element, version: element.version + 1 }));
        editor.props.onChange?.([], editor.appState as never, {});
    }

    /** Another page, or another device, changes a note. */
    changeElsewhere() {
        const editor = this.random.pick(this.editors);
        if (!editor) return;
        const isShown = this.random.next() < 0.85;
        const note = editor.notes[isShown ? editor.noteIndex : 1 - editor.noteIndex];
        // Often an item that the user has changed as well.
        const { changedRows } = note;
        const isShared = changedRows.length > 0 && this.random.next() < 0.5;
        const row = this.random.pick(isShared ? changedRows : note.rows);
        const kind = this.random.pick([ "draw", "change", "change", "remove", "add" ]);
        if (kind === "draw") {
            this.log.add(`another page draws in ${note.name}`);
            note.drawElsewhere();
        } else if (note.hasTwins) {
            return;
        } else if (kind === "add") {
            const known = [ ...this.exportedItems.map(({ item }) => item), ...editor.note.view ];
            const copied = this.random.next() < 0.6 ? this.random.pick(known) : undefined;
            const item = structuredClone(copied ?? buildItem(`theirs${nextNumber++}`, 1));
            note.saveElsewhere(this.changeWidth(item));
        } else if (row) {
            const item = JSON.parse(row.content) as Item;
            note.saveElsewhere(kind === "remove" ? item : this.changeWidth(item), row,
                kind === "remove");
        }
    }

    /** The user keeps this version, or loads the other one. */
    chooseVersion() {
        const [ id, question ] = this.random.pick([ ...this.questions ]) ?? [];
        if (!id || !question) return;
        const { note, buttons } = question;
        const isKept = this.random.next() < 0.5;
        const choice = isKept ? "keeps this" : "loads the other";
        this.log.add(`the user ${choice} version of ${note.name}`);
        this.questions.delete(id);
        if (isKept) {
            note.acceptConflict();
        } else {
            note.isDraft = true;
            for (const editor of this.editors.filter((other) => other.note === note)) {
                editor.isLoaded = false;
                note.isDraftComplete = true;
            }
        }
        buttons[isKept ? 0 : 1].onClick({ dismissToast: () => {} });
    }

    private changeWidth(item: Item) {
        item.elements[0].width = 1 + this.random.below(9);
        item.elements[0].versionNonce = nextNumber++;
        return item;
    }

    private ask({ id, notes = [], buttons = [] }: ToastOptionsWithRequiredId) {
        const note = [ ...this.server.notes.values() ].find(({ noteId }) => notes.includes(noteId));
        if (!id.startsWith("save-conflict-") || !note) return;
        this.log.add(`the user is asked about ${note.name}`);
        this.questions.set(id, { note, buttons });
    }

    /** The page closes a question that the user left open, and keeps the changes as a draft. */
    private closeQuestion(id: string) {
        const question = this.questions.get(id);
        if (!question) return;
        this.log.add(`a draft keeps the changes of ${question.note.name}`);
        question.note.isDraft = true;
        this.questions.delete(id);
    }

    // Starting and ending

    /** A canvas note, with items under IDs that others use for another version or another item. */
    private createNote(editor: Editor, index: number) {
        const titles = [ "p1", "p1 Wide", "p2", "p2 Wide", "p3" ]
            .filter(() => this.random.next() < 0.3);
        // Two devices have saved an item with one title while they were offline.
        const twin = this.random.next() < 0.1 ? this.random.pick(titles) : undefined;
        const items = [ ...titles, ...(twin ? [ twin ] : []) ].map((title) => {
            const [ id, name ] = title.split(" ");
            const [ shape, width ] = this.random.pick([ "box 1", "box 2", "box 3", "cloud 1" ])
                .split(" ");
            return { ...buildItem(shape, Number(width)), id, name };
        });
        const { componentId } = editor.component;
        const note = new NoteModel(
            `${editor.name}${index}`, items, !!twin, componentId, this.log);
        note.loadLibrary = () => new Promise((resolve, reject) => {
            const listed = note.listAttachments();
            editor.requestCount++;
            // The server can read the library some time before its answer arrives.
            const earlyRead = this.random.next() < 0.5 ? note.readLibrary(listed) : undefined;
            this.server.pending.push({
                name: `the library of ${note.name}`, finish: (answer) => {
                    const read = earlyRead ?? note.readLibrary(listed);
                    if (answer === "ok") {
                        note.reads.push(read);
                        resolve(read);
                        return;
                    }

                    // The list can fail, or the content of some of the attachments.
                    const isListed = read.rows.length > 0 && this.random.next() < 0.7;
                    const rows = isListed ? read.rows.filter(() => this.random.next() < 0.5) : [];
                    this.log.add(`the page reads ${rows.map(({ title }) => title)} only`);
                    const partialRead = { rows, isComplete: false };
                    note.reads.push(partialRead);
                    if (isListed) resolve(partialRead);
                    else reject(new Error("offline"));
                }
            });
        });
        this.server.notes.set(note.noteId, note);
        this.log.add(`${note.name} has ${items.map(describeEntry)}`);
        return note;
    }

    private mount(editor: Editor) {
        return act(async () => {
            render(
                <ParentComponent.Provider value={editor.component}>
                    <Canvas editor={editor} note={editor.note.fnote} />
                </ParentComponent.Provider>,
                editor.container
            );
        });
    }

    private async openEditor(editor: Editor) {
        await this.mount(editor);
        let initial: ExcalidrawInitialDataState | null | undefined;
        const loading = editor.props.initialData as Promise<ExcalidrawInitialDataState | null>;
        void loading.then((data) => {
            initial = data;
        });
        for (let round = 0; !initial; round++) {
            if (round > 20) this.log.fail(`${editor.name} never loads`, this.server.pendingNames);
            await tick();
            await act(async () => {
                for (const request of this.server.pending.splice(0)) {
                    request.finish(this.random.next() < 0.1 ? "fail" : "ok");
                }
            });
        }
        const read = editor.note.reads.at(-1);
        if (read) editor.note.takeLibrary(read);
        const { elements = [], libraryItems } = initial;
        editor.elements = structuredClone(elements) as unknown as DrawnElement[];
        editor.isLoaded = true;
        await act(async () => {
            await editor.setItems(restoreItems(await libraryItems as Item[]));
        });
    }

    /** The canvas shows another drawing. Without changes to save, it keeps its library. */
    private takeShownScene(editor: Editor) {
        const { requestCount } = editor;
        queueMicrotask(() => {
            if (editor.isLoaded || editor.requestCount !== requestCount) return;
            editor.isLoaded = true;
            editor.note.keepLibrary();
        });
    }

    /** The canvas shows the library that it has loaded, and can change that from then on. */
    private takeShownLibrary(api: unknown, items: Item[], isNextNote: boolean) {
        const editor = this.editors.find((other) => other.api === api);
        if (!editor) return;
        /** The own items that show what is selected. */
        const getSelected = () => [ ...editor.selected.values() ].flatMap((content) =>
            editor.note.view.filter((item) => describeItem(item) === content).map(describeEntry));
        const selectedBefore = getSelected();
        const wasLoaded = editor.isLoaded;
        if (!isNextNote) editor.note.checkSaved();
        // The library of a note that was just left can still arrive.
        const read = editor.note.findRead(items, isNextNote);
        if (read) {
            editor.isLoaded = true;
            editor.note.takeLibrary(read);
        }
        if (!isNextNote) {
            // Another page can have changed what is selected, or saved an item of a file.
            const isChanged = toSortedText(selectedBefore) !== toSortedText(getSelected());
            if (isChanged) this.shownLibraryCount++;
            return;
        }
        if (wasLoaded) {
            this.log.report(`${editor.name} loads its library again for another drawing`, items);
        }
        this.shownLibraryCount++;
        if (editor.selected.size) {
            this.log.report(`${editor.name} keeps the selection of another note`,
                [ ...editor.selected ]);
        }
    }

    /** Leaves the module without files, and the page without canvases, for the next run. */
    private async close() {
        this.server.files.clear();
        for (const editor of this.editors) {
            await act(async () => editor.toggle(false));
        }
        await act(async () => this.editors[0].toggle(true));
        await this.finishAll();
        for (const { container, root, notes } of this.editors) {
            await act(async () => render(null, container));
            root.remove();
            for (const { noteId } of notes) {
                delete froca.notes[noteId];
            }
        }
    }

    // Checks

    private async settleAndCheck() {
        await tick();
        while (this.page.frames.length) {
            for (const frame of this.page.frames.splice(0)) {
                frame();
            }
            await tick();
        }
        this.checkNow();
    }

    /** What always holds, whatever is on its way. */
    private checkNow() {
        this.log.throwReported();
        if (this.focused.isOpen) this.checkShownLibrary(this.focused);
        for (const editor of this.editors) {
            const { name, items, note } = editor;
            if (hasRepeated(items.map(({ id }) => id))) {
                this.log.fail(`${name} has two items with one ID`, items.map(describeEntry));
            }
            if (!editor.isLoaded) continue;
            const [ saved, owned ] = [ note.view.map(describeItem), note.owned ].map(toSortedText);
            if (saved !== owned) {
                this.log.fail(`${name} saves other items than its own`, { saved, owned });
            }
            if (hasRepeated(note.view.map(getTitle))) {
                this.log.fail(`${name} saves two items under one title`, note.view.map(getTitle));
            }
        }
        for (const editor of this.editors) {
            for (const note of editor.notes) {
                if (note !== editor.note || editor.isLoaded) note.checkTitles();
            }
        }
    }

    private checkShownLibrary({ name, items, selected }: Editor) {
        const { shownItems, pictures } = this.page;
        if (shownItems.map(({ id }) => id).join() !== items.map(({ id }) => id).join()) {
            this.log.fail(`the page shows another library than that of ${name}`,
                { shown: shownItems.map(describeItem), items: items.map(describeItem) });
        }
        const isThere = ([ selectedId, content ]: [ string, string ]) =>
            items.some((item) => item.id === selectedId && describeItem(item) === content);
        const gone = [ ...selected ].filter((entry) => !isThere(entry));
        if (gone.length) this.log.fail(`${name} has a selection of items that are gone`, gone);
        const wrong = shownItems.filter((item) => pictures.get(item.id) !== describeItem(item));
        if (wrong.length) {
            this.log.fail(`${name} shows a wrong picture`,
                wrong.map((item) => `${describeItem(item)} as ${pictures.get(item.id)}`));
        }
    }

    /** What is selected stays selected when something else changes, as long as it is there. */
    private async checkSelection(isExpected: boolean, change: () => Promise<void>) {
        const { focused, shownLibraryCount } = this;
        const selected = [ ...focused.selected.values() ];
        const before = toSortedText(selected);
        await change();
        if (!isExpected || !this.isSettled || this.shownLibraryCount !== shownLibraryCount) return;
        const contents = focused.items.map(describeItem);
        const after = toSortedText([ ...focused.selected.values() ]);
        const areThere = selected.every((content) => contents.includes(content));
        if (focused.isOpen && areThere && before !== after) {
            this.log.fail(`${focused.name} loses its selection`, { before, after });
        }
    }

    /** Lets everything arrive, and compares the notes with the server and the files. */
    private async checkAfterwards() {
        this.log.add("everything arrives");
        if (!this.isConnected) await act(async () => this.changeConnection());
        await this.finishAll();
        for (const note of this.server.notes.values()) {
            const difference = note.findDifference();
            if (difference) this.log.fail(`the server has another ${note.name}`, difference);
        }
        for (const { note, api } of this.editors) {
            // After a failed read, the next change tries again, as when the library opens.
            if (note.reads.at(-1)?.isComplete === false) {
                await act(async () => {
                    await api.updateLibrary({ libraryItems: (items) => items, merge: false });
                });
                await this.finishAll();
            }
            if (note.unseen.size) {
                this.log.fail(`${note.name} does not show what is saved`, [ ...note.unseen ]);
            }
        }

        const { focused } = this;
        if (!focused.isOpen || !this.hasLastList) return;
        const offered = this.server.getOfferedItems();
        const given = focused.fileItems.map(describeItem);
        const gone = given.filter((content) => !offered.includes(content));
        if (gone.length) this.log.fail("the library shows items of files that are gone", gone);
        const missing = offered.filter((content) =>
            !given.includes(content) && !focused.note.owned.includes(content));
        // A file whose reading failed is read again with the next list.
        if (missing.length && !focused.lacksItems && !this.server.hasFailedRead) {
            this.log.fail(`the library of ${focused.name} lacks items`, { given, missing });
        }
    }

    /** A library that opens has all items of the files, in their order. */
    private async checkOffer(editor: Editor) {
        if (editor.isOpen) {
            await act(async () => editor.toggle(false));
            await this.settleAndCheck();
        }
        this.log.add(`${editor.name} opens its library at the end`);
        this.focused = editor;
        await act(async () => editor.toggle(true));
        await this.finishAll();
        const given = editor.fileItems.map(describeItem);
        const expected = this.server.getOfferedItems()
            .filter((content) => !editor.note.owned.includes(content));
        if (given.join() !== expected.join()) {
            this.log.fail(`${editor.name} does not offer the items of the files`,
                { given, expected });
        }
    }

    private async finishAll() {
        await this.settleAndCheck();
        this.isSettled = true;
        const { server: { pending }, messages, questions } = this;
        for (let round = 0, quietRounds = 0; quietRounds < 2; round++) {
            if (round > 300) this.log.fail("the page never stops asking", this.server.pendingNames);
            const isHeard = [ ...this.server.notes.values() ]
                .every(({ unheardWriters }) => !unheardWriters.size);
            const isQuiet = !messages.length && !pending.length && !questions.size && isHeard;
            quietRounds = isQuiet ? quietRounds + 1 : 0;
            await this.checkSelection(!isQuiet && !questions.size, async () => {
                await act(async () => {
                    if (questions.size && this.random.next() < 0.5) {
                        this.chooseVersion();
                    } else if (messages.length && this.random.next() < 0.5) {
                        this.deliverMessage();
                    } else if (pending.length) {
                        this.finishRequest("ok");
                    } else if (!isHeard) {
                        await this.hearOfSaves();
                    } else {
                        // The page tries a failed save again after a pause.
                        vi.advanceTimersByTime(61_000);
                    }
                });
                await this.settleAndCheck();
            });
        }
    }
}

/** What all editors of the page share. */
class Page {

    /** Called when a canvas shows the drawing that it has loaded. */
    onSceneShown = (_editor: Editor) => {};

    editors: Editor[] = [];
    /** The items in every open library, which are those of the editor that changed its own last. */
    shownItems: Item[] = [];
    /** What the picture of each item shows, by its ID. */
    pictures = new Map<string, string>();
    frames: (() => void)[] = [];

    constructor() {
        vi.stubGlobal("requestAnimationFrame", (callback: () => void) =>
            this.frames.push(callback));
    }
}

/** An editor with the library store of Excalidraw 0.18.1 (`data/library.ts`), and its sidebar. */
class Editor {

    component = new Component();
    container = document.createElement("div");
    root = document.createElement("div");
    props: ReturnType<typeof useCanvasPersistence> = {};
    elements: DrawnElement[] = [];
    items: Item[] = [];
    /** What the selected items showed when they were selected, by their IDs. */
    selected = new Map<string, string>();
    appState: SidebarState = { openSidebar: null };
    /** The two notes that the user switches between. */
    notes: NoteModel[] = [];
    noteIndex = 0;
    /** Whether the library of the note is there, so that the user can change it. */
    isLoaded = false;
    /** How often the editor has asked for a library. */
    requestCount = 0;
    /** Whether the user has removed items of files since the library opened. They come back. */
    lacksItems = false;
    api = this.createApi() as unknown as ExcalidrawImperativeAPI;
    apiRef = { current: this.api };
    private onChange?: (elements: unknown, appState: unknown) => void;
    private updates: Promise<unknown>[] = [];

    constructor(readonly name: string, private page: Page) {
        page.editors.push(this);
        document.body.append(this.root);
    }

    get note() {
        return this.notes[this.noteIndex];
    }

    get isOpen() {
        return !!this.appState.openSidebar;
    }

    get canChange() {
        return this.isOpen && this.isLoaded;
    }

    /** The items of library files, which come after those of the canvas. */
    get fileItems() {
        return this.items.slice(this.note.owned.length);
    }

    toggle(isOpen: boolean) {
        this.selected.clear();
        this.lacksItems = false;
        this.appState = { openSidebar: isOpen ? { name: "default", tab: "library" } : null };
        this.onChange?.([], this.appState);
        this.draw();
    }

    setItems(items: Item[]) {
        return this.update(async () => items);
    }

    /** Draws the pictures, which Excalidraw keeps by ID, and marks the selected items. */
    draw() {
        if (!this.appState.openSidebar?.tab) return;
        const { shownItems, pictures } = this.page;
        for (const item of shownItems) {
            if (!pictures.has(item.id)) pictures.set(item.id, describeItem(item));
        }
        const counter = `<div class="library-actions-counter">${this.selected.size}</div>`;
        const checkbox = `<div class="library-unit__checkbox is-checked"></div>`;
        const markedCount = shownItems.filter(({ id }) => this.selected.has(id)).length;
        this.root.innerHTML = (this.selected.size ? counter : "") + checkbox.repeat(markedCount);
    }

    private createApi() {
        return {
            onChange: (callback: Editor["onChange"]) => {
                this.onChange = callback;
                return () => {
                    this.onChange = undefined;
                };
            },
            getAppState: () => this.appState,
            getSceneElements: () => this.elements,
            getFiles: () => ({}),
            addFiles: () => {},
            history: { clear: () => {} },
            updateScene: ({ appState, elements }: {
                appState?: Partial<SidebarState>; elements?: DrawnElement[];
            }) => {
                if (elements) {
                    this.elements = elements;
                    this.page.onSceneShown(this);
                }
                if (appState?.openSidebar === undefined) return;
                this.appState = { openSidebar: appState.openSidebar };
                // Without its tab, the library loses its selection.
                if (!appState.openSidebar?.tab) this.selected.clear();
                this.draw();
            },
            updateLibrary: ({ libraryItems, merge = false }: {
                libraryItems: Item[] | ((items: Item[]) => Item[]); merge?: boolean;
            }) => this.update(async () => {
                const items = restoreItems(typeof libraryItems === "function"
                    ? libraryItems(this.items) : libraryItems);
                if (!merge) return items;
                const added = items.filter((item) => isUnique(this.items, item));
                this.note.owned.push(...added.map(describeItem));
                return [ ...added, ...this.items ];
            })
        };
    }

    /** `Library.setLibrary()` and `notifyListeners()`: the last of several updates is reported. */
    private update(getItems: () => Promise<Item[]>) {
        const last = this.updates.at(-1);
        const run = async () => {
            await last;
            this.items = structuredClone(await getItems());
            return this.items;
        };
        const update = run().finally(() => {
            this.updates = this.updates.filter((other) => other !== update);
            if (!this.updates.length) this.reportChange();
        });
        this.updates.push(update);
        return update;
    }

    private reportChange() {
        this.page.shownItems = this.items;
        for (const editor of this.page.editors) {
            editor.draw();
        }
        const items = structuredClone(this.items);
        followLibrary(this.api, this.root, items);
        this.props.onLibraryChange?.(items);
        if (this.isLoaded) {
            this.note.takeView(structuredClone(getOwnItems(this.api, items)) as Item[]);
        }
    }
}

/** A canvas note: what the server has, what the page has heard of, and what the canvas owns. */
class NoteModel {

    fnote: FNote;
    /** Answers with the rows of the library, once the server does. */
    loadLibrary: () => Promise<LibraryRead> = async () => ({ rows: [], isComplete: true });
    rows: Row[];
    /** The answers to the canvas, which reads its library again when it changes elsewhere. */
    reads: LibraryRead[] = [];
    /** The attachments as `froca` has heard of them. */
    heardRows: Row[];
    blobId: string;
    content: string;

    /** What the items of the canvas show. */
    owned: string[];
    /** The items as the canvas saves them. */
    view: Item[];
    private lastEntries: string[] = [];
    /** Whether the user has not changed the library, so that no save has it. */
    isUntouched = true;
    /** The titles of the items that the user has changed since the library was loaded. */
    private changedTitles = new Set<string>();
    /**
     * Those of them that were removed. An item that comes back before the save only moves, which
     * is not saved.
     */
    private movedTitles = new Set<string>();

    /**
     * What another page has saved and the canvas has not shown, by `getKey()`: what the item
     * shows, or `null` if it is gone.
     */
    unseen = new Map<string, string | null>();
    /** The drawings that the page does not know, of another page or of a lost answer. */
    private unknownBlobIds = new Set<string>();
    /** Whether the positions can be those of two pages. */
    private hasTheirPositions = false;
    private isWrittenElsewhere = false;

    /** What was saved without an answer that arrived, for which a question is right. */
    private lostTitles = new Set<string>();
    /** Whether the page sends the last request again. */
    hasFailedRequest = false;
    /** The IDs of the components whose saves `froca` has not heard of. */
    unheardWriters = new Set<string>();
    /** Whether the page has not heard that another page changed the drawing. */
    isDrawingUnheard = false;
    /** The attachments that the last conflict named. */
    private conflict: SavedAttachmentBase[] = [];
    /** Whether a draft has the changes of the canvas, which then loads the other library. */
    isDraft = false;
    /** Whether that draft has all changes, as the canvas still showed them. */
    isDraftComplete = false;

    constructor(
        readonly name: string, items: Item[], readonly hasTwins: boolean,
        private componentId: string, private log: RunLog
    ) {
        this.content = JSON.stringify({
            type: "excalidraw", version: 2, files: {}, appState: {},
            elements: [ { id: "shape", type: "rectangle", version: 1 } ]
        });
        this.blobId = getBlobId(this.content);
        this.view = items;
        this.owned = items.map(describeItem);
        this.rows = items.map((item, index) => buildRow(item, 10 * (index + 1)));
        this.heardRows = this.rows;
        this.fnote = buildNote({ title: name, type: "canvas", content: this.content });
        this.fnote.getBlob = async () => ({ ...this.readBlob() }) as never;
        this.fnote.getAttachments = async () => this.heardRows as never;
        this.fnote.attachments = [];
        this.fnote.getAttachmentsByRole = async (role) => {
            if (role !== "canvasLibraryItem") return [];
            const { rows, isComplete } = await this.loadLibrary();
            const attachments = rows.map((row) => ({
                ...row,
                getBlob: async () => ({
                    blobId: row.blobId, getJsonContentSafely: () => JSON.parse(row.content)
                })
            }));
            // `froca` answers with `null` if it cannot read a content.
            const unread = { attachmentId: "unread", title: "unread", getBlob: async () => null };
            return [ ...attachments, ...(isComplete ? [] : [ unread ]) ] as never;
        };
    }

    get noteId() {
        return this.fnote.noteId;
    }

    get changedRows() {
        return this.rows.filter(({ title }) => this.changedTitles.has(title));
    }

    get isOwnUnheard() {
        return this.unheardWriters.has(this.componentId);
    }

    readBlob() {
        return { blobId: this.blobId, content: this.content };
    }

    /** What tells the attachments of the note apart: their titles, unless two have one title. */
    private getKey({ title, attachmentId }: SavedAttachmentBase) {
        return this.hasTwins ? attachmentId : title;
    }

    /** The attachments that the page has heard of. It asks again if it has no list. */
    listAttachments() {
        if (!this.fnote.attachments) this.heardRows = this.rows;
        this.fnote.attachments = [];
        return this.heardRows;
    }

    /** The attachments in `listed`, as the server has them now. One can be gone. */
    readLibrary(listed: Row[]): LibraryRead {
        const rows = this.rows.filter(({ attachmentId }) =>
            listed.some((row) => row.attachmentId === attachmentId));
        return { rows, isComplete: rows.length === listed.length };
    }

    /**
     * The answer that has `items`. An earlier one can arrive last. A canvas shows a part of the
     * library only if it has shown nothing of it before.
     */
    findRead(items: Item[], isNextNote: boolean) {
        const shown = items.map(describeItem).join();
        return this.reads.findLast(({ rows, isComplete }) => (isComplete || isNextNote)
            && toSortedRows(rows).map(({ content }) => describeContent(content)).join() === shown);
    }

    /** The canvas has loaded `read` from the server, and shows it. */
    takeLibrary({ rows, isComplete }: LibraryRead) {
        const loaded = toSortedRows(rows);
        // A new item can get the position of one that the canvas has not read.
        if (!isComplete) this.isWrittenElsewhere = true;
        this.view = loaded.map(({ content }) => JSON.parse(content));
        this.owned = this.view.map(describeItem);
        this.lastEntries = [];
        this.changedTitles.clear();
        this.movedTitles.clear();
        this.lostTitles.clear();
        this.isDraft = false;
        this.isDraftComplete = false;

        this.unseen.clear();
        for (const row of this.rows) {
            const isShown = loaded.some(({ attachmentId, content }) =>
                attachmentId === row.attachmentId && content === row.content);
            if (!isShown) this.unseen.set(this.getKey(row), describeContent(row.content));
        }
        const keys = this.rows.map((row) => this.getKey(row));
        for (const key of loaded.map((row) => this.getKey(row))) {
            if (!keys.includes(key)) this.unseen.set(key, null);
        }
        if (!this.unseen.size) this.hasTheirPositions = false;
    }

    /** The user has loaded another drawing, and the library is as it was saved. */
    keepLibrary() {
        this.checkSaved();
        this.isDraft = false;
        this.isDraftComplete = false;
    }

    /** A library that is read again replaces no change that the server does not have. */
    checkSaved() {
        if (this.hasTwins) return;
        for (const title of this.changedTitles) {
            const item = this.view.find((other) => getTitle(other) === title);
            const row = this.rows.find((other) => other.title === title);
            const isSaved = (item && describeItem(item)) === (row && describeContent(row.content));
            if (!isSaved && !this.unseen.has(title)) {
                this.log.report("a canvas loses a change that is not saved", title);
            }
        }
    }

    /** The canvas saves its library as `items` from now on. */
    takeView(items: Item[]) {
        const [ before, after ] = [ this.view, items ].map((view) =>
            new Map(view.map((item) => [ getTitle(item), describeItem(item) ])));
        for (const title of new Set([ ...before.keys(), ...after.keys() ])) {
            if (before.get(title) !== after.get(title)) this.changedTitles.add(title);
            if (!after.has(title)) this.movedTitles.add(title);
        }
        this.view = items;
    }

    drawElsewhere() {
        const { elements, ...scene } = JSON.parse(this.content);
        const drawn = elements.map((element: DrawnElement) =>
            ({ ...element, version: element.version + 1000 }));
        this.content = JSON.stringify({ ...scene, elements: drawn });
        this.blobId = getBlobId(this.content);
        this.unknownBlobIds.add(this.blobId);
        this.isDrawingUnheard = true;
    }

    /** Another page saves `item` as a new attachment, or changes or removes `row`. */
    saveElsewhere(item: Item, row?: Row, isRemoved = false) {
        const title = row?.title ?? getTitle(item);
        if (!row && this.rows.some((other) => other.title === title)) return;
        const firstPosition = Math.min(20, ...this.rows.map(({ position }) => position));
        const saved = buildRow(item, row?.position ?? firstPosition - 10, row?.attachmentId);
        this.rows = row
            ? this.rows.flatMap((other) => other !== row ? other : isRemoved ? [] : saved)
            : [ ...this.rows, saved ];
        this.unseen.set(title, isRemoved ? null : describeItem(item));
        this.hasTheirPositions = true;
        this.isWrittenElsewhere = true;
        this.unheardWriters.add("another page");
        const action = isRemoved ? "removes" : row ? "changes" : "adds";
        this.log.add(`another page ${action} ${title} in ${this.name}: ${describeItem(item)}`);
    }

    /** What is wrong with the attachments on the server, once everything has arrived. */
    findDifference() {
        if (this.isDraft) return;
        const stored = this.rows.map(({ title, content }) =>
            `${title} ${describeContent(content)}`);
        if (this.hasTwins) {
            // The second item of a title has another one in the editor.
            const theirs = [ ...this.unseen.values() ].filter((content) => content !== null);
            const [ actual, expected ] = [
                stored.map((entry) => entry.split(" ").at(-1) ?? ""),
                [ ...this.view.map(describeItem), ...theirs ]
            ].map(toSortedText);
            return actual === expected ? undefined : { actual, expected };
        }

        const expected = new Map(this.view.map((item) => [ getTitle(item), describeItem(item) ]));
        for (const [ title, content ] of this.unseen) {
            if (content === null) expected.delete(title);
            else expected.set(title, content);
        }
        const entries = Array.from(expected, (entry) => entry.join(" "));
        return toSortedText(stored) !== toSortedText(entries)
            ? { stored, expected: entries } : this.findWrongOrder();
    }

    private findWrongOrder() {
        if (this.hasTheirPositions) return;
        const entries = this.view.map((item) => ({
            title: getTitle(item),
            position: this.rows.find(({ title }) => title === getTitle(item))?.position ?? NaN
        }));
        const isRight = entries.every(({ title, position }, index) => {
            const last = entries[index - 1];
            return !last || last.position < position
                // Two pages can give one position to their new items.
                || (last.position === position && this.isWrittenElsewhere)
                || this.movedTitles.has(title) || this.movedTitles.has(last.title);
        });
        return isRight ? undefined : { entries };
    }

    /** An item keeps its title on the server for as long as the canvas has it. */
    checkTitles() {
        if (this.isDraft) return;
        const entries = this.view.map(describeEntry);
        for (const content of new Set(this.owned)) {
            const count = this.owned.filter((other) => other === content).length;
            const last = this.lastEntries.filter((entry) => entry.endsWith(` ${content}`));
            const kept = last.filter((entry) => entries.includes(entry));
            if (kept.length < Math.min(last.length, count)) {
                this.log.fail(`${this.name} saves ${content} under another title`,
                    { last, entries });
            }
        }
        this.lastEntries = entries;
    }

    /** Saves as `updateNoteData()` in core does, and answers with the conflict if it is refused. */
    save({ content, attachments = [], base }: SaveNoteDataRequest, isAnswerLost: boolean) {
        const matches = matchRows(this.rows, attachments);
        const refused = attachments.filter((row) => {
            const match = matches.get(row);
            return match && match.blobId !== row.blobId && (!row.attachmentId || !!row.blobId)
                && (row.isDeleted || match.content !== row.content);
        });
        const isOtherDrawing = !!base && base.blobId !== this.blobId;
        if (base && (refused.length || isOtherDrawing)) {
            this.checkRefusal(refused.flatMap((row) => matches.get(row) ?? []), isOtherDrawing);
            const named = attachments.flatMap((row) => matches.get(row) ?? []);
            if (!isAnswerLost) this.conflict = named;
            return { conflict: {
                reason: "version", message: "", blobId: this.blobId, content: this.content,
                type: "canvas", mime: "application/json", isVersioned: true, attachments: named
            } };
        }

        for (const row of attachments) {
            this.checkSavedRow(row, matches.get(row));
        }
        // The server skips a row with the ID of an attachment that is gone.
        const saved = this.applyRows(
            attachments.filter((row) => !row.attachmentId || matches.has(row)), matches);
        this.rows = saved.rows;
        this.content = content;
        this.blobId = getBlobId(content);
        if (attachments.length) this.unheardWriters.add(this.componentId);
        if (isAnswerLost) {
            this.unknownBlobIds.add(this.blobId);
            for (const { title } of attachments) {
                this.lostTitles.add(title);
            }
        }
        return { answer: { blobId: this.blobId, attachments: saved.changed } };
    }

    /** The user keeps the version of the canvas over what the last conflict named. */
    acceptConflict() {
        for (const named of this.conflict) {
            const isCurrent = this.rows.some((row) =>
                this.getKey(row) === this.getKey(named) && row.blobId === named.blobId);
            if (isCurrent) this.unseen.delete(this.getKey(named));
        }
    }

    /** A draft has the changes of the canvas, and the other items as the server has them. */
    checkDraft(attachments: SavedAttachmentRow[] = []) {
        if (this.hasTwins || !this.isDraftComplete) return;
        const { rows } = this.applyRows(attachments, matchRows(this.rows, attachments));
        const sentTitles = attachments.map(({ title }) => title);
        for (const title of this.changedTitles) {
            if (this.unseen.has(title) && !sentTitles.includes(title)) continue;
            const expected = this.view.find((item) => getTitle(item) === title);
            const kept = rows.filter((row) => row.title === title)
                .map(({ content }) => describeContent(content));
            // An item that another page has saved since stays, if the canvas removes the last one.
            const isTheirs = !expected && kept.join() === this.unseen.get(title);
            if (!isTheirs && kept.join() !== (expected ? describeItem(expected) : "")) {
                this.log.report("a draft has another version of an item",
                    { title, kept, expected: expected && describeItem(expected) });
            }
        }
    }

    private applyRows(attachments: SavedAttachmentRow[], matches: ReturnType<typeof matchRows>) {
        const deleted = new Set<Row>();
        const changed: Row[] = [];
        const replaced = new Map<Row, Row>();
        for (const row of attachments) {
            const match = matches.get(row);
            if (row.isDeleted) {
                if (match) deleted.add(match);
                continue;
            }
            const { title, content, position = 0 } = row;
            const attachmentId = match?.attachmentId ?? `new${nextNumber++}`;
            const blobId = match?.content === content ? match.blobId : `blob${nextNumber++}`;
            const saved = { attachmentId, blobId, title, content, position };
            changed.push(saved);
            if (match) replaced.set(match, saved);
        }
        const added = changed.filter((row) => ![ ...replaced.values() ].includes(row));
        const rows = this.rows.filter((row) => !deleted.has(row))
            .map((row) => replaced.get(row) ?? row);
        return { rows: [ ...rows, ...added ], changed };
    }

    private checkRefusal(refused: Row[], isOtherDrawing: boolean) {
        const shown = refused.filter((row) =>
            !this.unseen.has(this.getKey(row)) && !this.lostTitles.has(row.title));
        if (shown.length) this.log.report("the server refuses a save", shown);
        if (isOtherDrawing && !this.unknownBlobIds.has(this.blobId)) {
            this.log.report("a save is based on another drawing", this.name);
        }
    }

    private checkSavedRow({ title, content, isDeleted }: SavedAttachmentRow, match?: Row) {
        if (this.isUntouched) {
            this.log.report("a canvas saves a library that has not changed", title);
        }
        if (!this.changedTitles.has(title) && !this.hasTwins) {
            this.log.report("a save has an item that the user has not changed", title);
        }
        const key = match ? this.getKey(match) : title;
        if (this.unseen.has(key) && match && (isDeleted || match.content !== content)) {
            this.log.report("a save replaces a version that the page has not shown", title);
        }
        // An item that another page has saved since stays, if the canvas removes the last one.
        if (!isDeleted || match || !this.unseen.get(key)) this.unseen.delete(key);
    }
}

/** The server, whose requests wait until the simulation answers them. */
class FakeServer {

    pending: PendingRequest[] = [];
    notes = new Map<string, NoteModel>();
    files = new Map<string, LibraryFileNote>();
    /** The last request for the list of library files. */
    lastList?: PendingRequest;
    hasFailedRead = false;

    constructor(private random: Random, private log: RunLog) {
        server.put = ((url: string, data: SaveNoteDataRequest) =>
            this.saveNote(this.getNote(url), data)) as typeof server.put;
        server.post = ((url: string, data: Partial<SaveNoteDataRequest>) =>
            this.saveDraft(this.getNote(url), data)) as typeof server.post;
        server.get = ((url: string) => (url === "canvas-libraries"
            ? this.listFiles() : this.readNote(this.getNote(url)))) as typeof server.get;
        vi.stubGlobal("fetch", (url: string) => this.readFile(url));
    }

    get pendingNames() {
        return this.pending.map(({ name }) => name);
    }

    /** What the items of the library files show, each once, in the order of the files. */
    getOfferedItems() {
        const items = this.getListedFiles().flatMap((file) => file.items);
        return [ ...new Set(items.map((item) => item.split(":").slice(0, 2).join(":"))) ];
    }

    private getNote(url: string) {
        const note = this.notes.get(url.split("/")[1]);
        if (!note) throw new Error(`Unknown request: ${url}`);
        return note;
    }

    /** The files that the route lists: one for each content, ordered by title. */
    private getListedFiles() {
        const listed = [ ...this.files.values() ].filter(({ title, isOff, isDeleted }) =>
            !isOff && !isDeleted && title.endsWith(".excalidrawlib"));
        const byContent = new Map(listed.map((file) => [ file.items.join(), file ]));
        return [ ...byContent.values() ].sort((a, b) => a.title.localeCompare(b.title));
    }

    private listFiles() {
        const createList = () => this.getListedFiles().map(({ id, title, items }) =>
            ({ entityName: "notes", entityId: id, title, blobId: items.join() }) as const);
        let list: CanvasLibraryFile[] | undefined;
        this.hasFailedRead = false;
        return this.wait("the list", () => list ?? createList(), {
            // The server makes the list some time before it arrives.
            prepare: () => {
                list ??= createList();
            },
            onSent: (request) => {
                this.lastList = request;
            }
        });
    }

    private async readFile(url: string) {
        const [ , id, blobId ] = url.match(/notes\/(.*)\/open\?blobId=(.*)$/) ?? [];
        try {
            return await this.wait(`the content of ${id}`, () => {
                const file = this.files.get(id);
                return !file || file.isDeleted || file.items.join() !== blobId
                    ? new Response("", { status: 409 })
                    : new Response(JSON.stringify(file.items.map(buildFileItem)));
            });
        } catch {
            this.hasFailedRead = true;
            return new Response("", { status: 500 });
        }
    }

    private readNote(note: NoteModel) {
        return this.wait(`the drawing of ${note.name}`, () => note.readBlob(), { note });
    }

    private saveDraft(note: NoteModel, { attachments }: Partial<SaveNoteDataRequest>) {
        return this.wait(`a draft of ${note.name}`, () => {
            note.checkDraft(attachments);
            return { isKept: true };
        }, { note });
    }

    private saveNote(note: NoteModel, data: SaveNoteDataRequest) {
        this.log.add(`the page sends ${data.attachments?.map(describeRow)} to ${note.name}`);
        return new Promise((resolve, reject) => this.pending.push({
            name: `a save of ${note.name}`, note, finish: (answer) => {
                // The server can save the change, and its answer gets lost.
                const isLost = answer === "fail" && this.random.next() < 0.5;
                note.hasFailedRequest = answer === "fail";
                const result = answer === "ok" || isLost ? note.save(data, isLost) : undefined;
                if (answer === "fail" || !result) {
                    this.log.add(isLost ? "the server got it" : "the server did not get it");
                    reject(new Error("offline"));
                } else if (result.conflict) {
                    this.log.add("the server refuses it");
                    reject(JSON.stringify(result.conflict));
                } else {
                    resolve(result.answer);
                }
            }
        }));
    }

    /** Answers with `getAnswer()` once the simulation finishes the request. */
    private wait<T>(name: string, getAnswer: () => T, { note, prepare, onSent }: {
        note?: NoteModel; prepare?: () => void; onSent?: (request: PendingRequest) => void;
    } = {}) {
        return new Promise<T>((resolve, reject) => {
            const request: PendingRequest = {
                name, note, prepare, finish: (answer) => {
                    if (note) note.hasFailedRequest = answer === "fail";
                    if (answer === "ok") resolve(getAnswer());
                    else reject(new Error("offline"));
                }
            };
            this.pending.push(request);
            onSent?.(request);
        });
    }
}

/** The events of a run, which a failure prints. */
class RunLog {

    private events: string[] = [];
    private reported: Error | undefined;

    constructor(private seed: number) {}

    add(event: string) {
        this.events.push(event);
    }

    fail(what: string, detail: unknown): never {
        const text = `seed ${this.seed}: ${what}: ${JSON.stringify(detail)}`;
        throw new Error([ text, ...this.events ].join("\n"));
    }

    /** Fails at the next check, as the page catches the errors of a request. */
    report(what: string, detail: unknown) {
        try {
            this.fail(what, detail);
        } catch (e) {
            this.reported ??= e as Error;
        }
    }

    throwReported() {
        if (this.reported) throw this.reported;
    }
}

/** Random numbers that are the same for a seed (mulberry32). */
class Random {

    private state: number;

    constructor(seed: number) {
        this.state = seed * 2654435761;
    }

    next() {
        this.state = (this.state + 0x6D2B79F5) | 0;
        let mixed = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
    }

    below(count: number) {
        return Math.floor(this.next() * count);
    }

    pick<T>(list: readonly [ T, ...T[] ]): T;
    pick<T>(list: readonly T[]): T | undefined;
    pick<T>(list: readonly T[]) {
        return list[this.below(list.length)];
    }
}

type Answer = "ok" | "fail";
type Item = LibraryItem & {
    elements: { id: string; width: number; versionNonce: number; index?: string }[];
};
type QuestionButton = NonNullable<ToastOptionsWithRequiredId["buttons"]>[number];

interface PendingRequest {
    name: string;
    /** The note that the request saves, or that a save has to read. */
    note?: NoteModel;
    finish(answer: Answer): void;
    /** Makes the answer now, which the page gets later. */
    prepare?(): void;
}

/** What the page has read of a library. */
interface LibraryRead {
    rows: Row[];
    /** Whether it has the content of all attachments. */
    isComplete: boolean;
}

/** An attachment that has a library item. */
interface Row extends SavedAttachmentBase {
    content: string;
    position: number;
}

interface LibraryFileNote {
    id: string;
    title: string;
    items: string[];
    isOff: boolean;
    isDeleted: boolean;
}

interface FakeEntityChange {
    entityName: string;
    entityId: string;
    entity?: Record<string, string | undefined>;
}

interface FrontendUpdate {
    type: "frontend-update";
    data: { entityChanges: FakeEntityChange[] };
}

interface DrawnElement {
    id: string;
    type: string;
    version: number;
}

interface SidebarState {
    openSidebar: { name: string; tab?: string } | null;
}

function Canvas({ editor, note }: { editor: Editor; note: FNote }) {
    editor.props = useCanvasPersistence(note, null, editor.apiRef, "light", false);
    return <LibraryFiles apiRef={editor.apiRef} root={editor.root} />;
}

/** A number that no other run uses, as the page remembers IDs and blobs. */
let nextNumber = 1000;

function buildItem(elementId: string, width: number): Item {
    const element = { id: elementId, width, versionNonce: nextNumber++, index: "a0" };
    const item = { id: `item${nextNumber++}`, status: "unpublished", created: 1 };
    return { ...item, elements: [ element ] } as unknown as Item;
}

/** An item as a file has it, which gives each reading the same random number. */
function buildFileItem(description: string) {
    const [ elementId, width, hasIndex ] = description.split(":");
    const element = { id: elementId, width: Number(width), versionNonce: 1 };
    return {
        id: `file-${elementId}`, status: "unpublished", created: 1,
        elements: [ hasIndex ? { ...element, index: "a0" } : element ]
    };
}

function buildRow(item: Item, position: number, attachmentId = `new${nextNumber++}`): Row {
    return {
        attachmentId, blobId: `blob${nextNumber++}`, title: getTitle(item),
        content: JSON.stringify(item), position
    };
}

/** Excalidraw gives an element without an `index` one, and then changes its random number. */
function restoreItems(items: Item[]) {
    return structuredClone(items).map((item) => ({
        ...item,
        elements: item.elements.map((element) => element.index
            ? element : { ...element, index: "a0", versionNonce: nextNumber++ })
    })) as Item[];
}

/** Whether Excalidraw adds an imported item, as `isUniqueItem()` does. */
function isUnique(items: Item[], { elements: [ imported ] }: Item) {
    return !items.some(({ elements: [ { id, versionNonce } ] }) =>
        id === imported.id && versionNonce === imported.versionNonce);
}

/** The rows that `attachments` replace or delete, as `matchAttachmentRows()` in core finds them. */
function matchRows(rows: Row[], attachments: SavedAttachmentRow[]) {
    const matches = new Map<SavedAttachmentRow, Row>();
    const remaining = toSortedRows(rows);
    const groups = [
        attachments.filter(({ attachmentId }) => attachmentId),
        attachments.filter(({ attachmentId, isDeleted }) => !attachmentId && isDeleted),
        attachments.filter(({ attachmentId, isDeleted }) => !attachmentId && !isDeleted)
    ];
    for (const attachment of groups.flat()) {
        const index = remaining.findIndex(({ attachmentId, title }) => attachment.attachmentId
            ? attachmentId === attachment.attachmentId : title === attachment.title);
        if (index >= 0) matches.set(attachment, remaining.splice(index, 1)[0]);
    }
    return matches;
}

function toSortedRows(rows: Row[]) {
    return rows.toSorted((a, b) => a.position - b.position);
}

function getBlobId(content: string) {
    return `blob of ${content}`;
}

function getTitle({ id, name }: Item) {
    return `${id}${name}`;
}

/** What an item shows, as `<element ID>:<width>`. */
function describeItem({ elements: [ { id, width } ] }: Item) {
    return `${id}:${width}`;
}

function describeContent(content: string) {
    return describeItem(JSON.parse(content));
}

function describeEntry(item: Item) {
    return `${getTitle(item)} ${describeItem(item)}`;
}

function describeRow({ title, attachmentId, blobId, isDeleted }: SavedAttachmentRow) {
    return `${isDeleted ? "no " : ""}${title} (${attachmentId ?? "by title"}, ${blobId})`;
}

function hasRepeated(values: string[]) {
    return new Set(values).size < values.length;
}

function toSortedText(values: string[]) {
    return values.toSorted().join();
}

function tick() {
    return act(async () => {
        for (let round = 0; round < 4; round++) {
            await new Promise((resolve) => setImmediate(resolve));
        }
    });
}
