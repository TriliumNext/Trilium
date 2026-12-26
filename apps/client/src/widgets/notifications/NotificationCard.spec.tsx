import type {
    NotificationRenderContext, NotificationRenderHook, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const copyTextWithToast = vi.hoisted(() => vi.fn());

vi.mock("../../services/notification_core_channels", () =>
    import("../../test/fake_notification_host"));
vi.mock("../../services/i18n", () => ({
    t: (key: string, options?: { name?: string }) =>
        (options?.name === undefined ? key : `${key}: ${options.name}`)
}));
vi.mock("../../services/clipboard_ext", () => ({ copyTextWithToast }));
// The real i18n is not initialized under test; the stub renders the components that it wires in.
vi.mock("react-i18next", () => ({
    Trans: ({ i18nKey, components }: {
        i18nKey: string; components: Record<string, preact.VNode>
    }) => (
        <span data-i18n-key={i18nKey}>{Object.values(components)}</span>
    )
}));

import contextMenu, { type MenuCommandItem } from "../../menus/context_menu";
import dialog from "../../services/dialog";
import { pickItemForAction } from "../../services/notification_presses";
import notificationStore from "../../services/notifications";
import options from "../../services/options";
import { DUE_CARD_HOOK } from "../../services/reminder_cards";
import { buildNote } from "../../test/easy-froca";
import { fakeHost, fakePort } from "../../test/fake_notification_host";
import { renderInto } from "../../test/render";
import { formatDateTime } from "../../utils/formatters";
import NotificationCard, { TransientNotificationCard } from "./NotificationCard";

const NOW_MS = Date.UTC(2026, 10, 27, 10, 5, 0);
/** The `raisedAt` of `makeNotification()`. */
const RAISED_AT = new Date(Date.UTC(2026, 10, 27, 10, 0, 0));
/** The items of the item pickers that the specs ask for. */
const DELAYS = [ { key: "5m", caption: "5 minutes" }, { key: "10m", caption: "10 minutes" } ];

function makeNotification(overrides: Partial<TriliumNotification> = {}): TriliumNotification {
    return {
        notificationId: "cardHash0000000000001",
        id: "card",
        raisedAt: "2026-11-27 10:00:00.000Z",
        updatedAt: "2026-11-27 10:00:00.000Z",
        revision: "r",
        category: "general",
        type: "standard",
        attentionLevel: "medium",
        state: "pending",
        producer: "trilium:test",
        title: "Backup finished",
        ...overrides
    };
}

async function renderCard(notification: TriliumNotification, onOpened = vi.fn()) {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <NotificationCard notification={notification} nowMs={NOW_MS} onOpened={onOpened} />);
    });
    const card = container?.querySelector<HTMLElement>(".notification-card");
    if (!card) {
        throw new Error("The card was not rendered");
    }
    return card;
}

async function renderTransientCard(overrides: Partial<TransientNotification> = {}) {
    const transient: TransientNotification = {
        id: "spec-transient", type: "transient", producer: "client",
        createdAt: "2026-11-27 10:00:00.000Z", title: "Importing", progress: 0.25, ...overrides
    };
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <TransientNotificationCard notification={transient} nowMs={NOW_MS} />);
    });
    const card = container?.querySelector<HTMLElement>(".notification-card.is-transient");
    if (!card) {
        throw new Error("The card was not rendered");
    }
    return card;
}

beforeEach(() => {
    fakePort.invoke.mockResolvedValue({ outcome: "opened" });
});

afterEach(() => {
    fakeHost.reset();
    vi.restoreAllMocks();
});

function buttonsOf(card: HTMLElement) {
    return [ ...card.querySelectorAll<HTMLButtonElement>(".notification-card-actions button") ];
}

/** Presses a key on an element, and tells whether its default action was prevented. */
async function press(target: Element | null, key: string, options: KeyboardEventInit = {}) {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
    await act(async () => {
        target?.dispatchEvent(e);
    });
    return e.defaultPrevented;
}

/**
 * Asks for a pick beside `button`, as a handler does, and waits for the popup to show.
 *
 * @returns the answer in an object, so that awaiting this does not wait for the pick.
 */
async function openPicker(button: HTMLElement) {
    const answer = pickItemForAction(button, { items: DELAYS, isSearchable: false });
    await vi.waitFor(() => expect(shownPopup().style.visibility).toBe("visible"));
    return { answer };
}

function shownPopup() {
    const popup = document.querySelector<HTMLElement>(".tn-popup.item-picker-popup");
    if (!popup) {
        throw new Error("The item picker popup is not shown.");
    }
    return popup;
}

/** Opens the card's context menu, and gives the items that it would show. */
function openMenu(card: HTMLElement) {
    const show = vi.spyOn(contextMenu, "show").mockResolvedValue();
    card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    return (show.mock.lastCall?.[0].items ?? []) as MenuCommandItem<never>[];
}

describe("NotificationCard", () => {
    it("shows the icon, the title, the time and the description with its line breaks", async () => {
        const card = await renderCard(makeNotification({
            description: "First line\nsecond line", attentionLevel: "high", icon: "bx bx-check",
            category: "reminder"
        }));

        expect(card.classList).toContain("is-pending");
        expect(card.classList).toContain("attention-high");
        expect(card.dataset.notificationId).toBe("cardHash0000000000001");
        expect(card.querySelector(".notification-card-icon")?.className).toContain("bx-check");
        expect(card.querySelector(".notification-card-title")?.textContent).toBe("Backup finished");
        expect(card.querySelector(".notification-card-description")?.textContent)
            .toBe("First line\nsecond line");
        const time = card.querySelector(".notification-card-time");
        expect(time?.textContent).toBe("5 minutes ago");
        expect(time?.getAttribute("title")).toBeTruthy();

        // The info line of a built-in notification has its date and time and its category.
        expect(card.querySelector(".notification-card-info")?.textContent)
            .toBe(`${formatDateTime(RAISED_AT)} • notification_settings.categories.reminder`);
        expect(card.querySelector(".notification-card-info .notification-card-date .bx-time"))
            .not.toBeNull();
        expect(card.querySelector(".notification-card-info .notification-card-category")
            ?.getAttribute("title")).toBe("notifications.category-tooltip");
        expect(card.querySelector(".notification-card-source")).toBeNull();
    });

    it("shows the title and the icon of its note when it has none, and marks bidi characters",
        async () => {
            const note = buildNote({ title: "Dentist", "#iconClass": "bx bx-plus-medical" });
            const card = await renderCard(makeNotification({
                title: undefined, noteId: note.noteId, description: "Due \u{202E}today",
                category: "reminder"
            }));
            await vi.waitFor(() => expect(card.querySelector(".notification-card-title")
                ?.textContent).toBe("Dentist"));
            expect(card.querySelector(".notification-card-icon")?.classList)
                .toContain("bx-plus-medical");
            expect(card.querySelector(".notification-card-description")?.textContent)
                .toBe("Due [U+202E]today");

            const withIcon = await renderCard(makeNotification({
                noteId: note.noteId, icon: "bx bx-check"
            }));
            const icon = withIcon.querySelector(".notification-card-icon");
            expect(icon?.classList).toContain("bx-check");
            expect(icon?.classList).not.toContain("bx-plus-medical");
        });

    it("opens its place on a click, and its dot marks it read", async () => {
        const onOpened = vi.fn();
        const note = buildNote({ title: "Linked" });
        const notification = makeNotification({ link: `#root/${note.noteId}` });
        const card = await renderCard(notification, onOpened);
        const main = card.querySelector<HTMLElement>(".notification-card-main");
        expect(main?.classList).toContain("is-clickable");

        await act(async () => main?.click());
        expect(fakePort.invoke).toHaveBeenCalledWith(notification, null);
        expect(onOpened).toHaveBeenCalledOnce();

        await press(card, "Enter");
        expect(fakePort.invoke).toHaveBeenCalledTimes(2);
        expect(onOpened).toHaveBeenCalledTimes(2);

        // A card whose place cannot be opened keeps the panel open.
        fakePort.invoke.mockResolvedValue({ outcome: "no-handler" });
        await act(async () => main?.click());
        expect(fakePort.invoke).toHaveBeenCalledTimes(3);
        expect(onOpened).toHaveBeenCalledTimes(2);

        const dot = card.querySelector<HTMLButtonElement>("button.notification-read-dot");
        expect(dot?.className).toContain("bx-check");
        await act(async () => dot?.click());
        expect(fakePort.setState).toHaveBeenCalledWith([ notification ], "read");
        expect(fakePort.invoke).toHaveBeenCalledTimes(3);
    });

    it("has no click and no dot when it has no place and is read", async () => {
        const card = await renderCard(makeNotification({ state: "read" }));
        const main = card.querySelector<HTMLElement>(".notification-card-main");

        expect(main?.classList).not.toContain("is-clickable");
        await act(async () => main?.click());
        await press(card, "Enter");
        expect(fakePort.invoke).not.toHaveBeenCalled();
        expect(card.querySelector(".notification-read-dot")).toBeNull();
        expect(card.querySelector(".notification-read-dot-slot")).not.toBeNull();
    });

    it("names a script or a client that raised it", async () => {
        const script = buildNote({ title: "My reminder script" });
        const fromScript = await renderCard(
            makeNotification({ producer: `script:${script.noteId}` }));
        const source = fromScript.querySelector(".notification-card-source [data-i18n-key]");
        expect(source?.getAttribute("data-i18n-key")).toBe("notifications.source-script");
        await vi.waitFor(() => expect(source?.querySelector("a")?.textContent)
            .toContain("My reminder script"));

        const fromClient = await renderCard(makeNotification({ producer: "client" }));
        expect(fromClient.querySelector(".notification-card-source")?.textContent)
            .toBe("notifications.source-client");
        expect(fromClient.querySelector(".notification-card-info")?.textContent).toBe(
            `${formatDateTime(RAISED_AT)} • notification_settings.categories.general`
            + " • notifications.source-client");
    });

    it("names the ETAPI token that raised it, as text, or ETAPI without a name", async () => {
        const sourceOf = async (overrides: Partial<TriliumNotification>) =>
            (await renderCard(makeNotification(overrides)))
                .querySelector(".notification-card-source")?.textContent;

        expect(await sourceOf({ producer: "etapi:aBcD1234EfGh", etapiTokenName: "Backup job" }))
            .toBe("notifications.source-etapi: Backup job");
        expect(await sourceOf({ producer: "etapi:aBcD1234EfGh" }))
            .toBe("notifications.source-etapi-unnamed");
        expect(await sourceOf({ producer: "etapi" })).toBe("notifications.source-etapi-unnamed");
        expect(await sourceOf({
            producer: "etapi:aBcD1234EfGh", etapiTokenName: "Back\u{202E}up <b>job</b>"
        })).toBe("notifications.source-etapi: Back[U+202E]up <b>job</b>");
    });

    it("shows a progress bar, which moves without end for a negative progress", async () => {
        const half = await renderCard(makeNotification({ progress: 0.5, progressLabel: "Half" }));
        const bar = half.querySelector(".tn-progress-bar");
        expect(bar?.getAttribute("aria-valuenow")).toBe("0.5");
        expect(bar?.classList).not.toContain("is-indeterminate");
        expect(half.querySelector(".notification-card-progress span")?.textContent).toBe("Half");

        const unknown = await renderCard(makeNotification({ progress: -1 }));
        expect(unknown.querySelector(".tn-progress-bar")?.classList).toContain("is-indeterminate");

        const none = await renderCard(makeNotification());
        expect(none.querySelector(".notification-card-progress")).toBeNull();
    });

    it("shows its actions once a handler on this client registers, and runs them", async () => {
        const actions = [ { id: "snooze", caption: "Snooze", icon: "bx bx-time" },
            { id: "done", caption: "" } ];
        const notification = makeNotification({ actions, handler: "spec:card" });
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const card = await renderCard(notification);
        expect(buttonsOf(card)).toEqual([]);
        expect(card.querySelector(".notification-card-main.is-clickable")).toBeNull();

        await act(async () => fakeHost.registerHandler("spec:card"));
        const buttons = buttonsOf(card);
        expect(buttons.map((button) => button.textContent?.trim()))
            .toEqual([ "Snooze", "notifications.action-generic" ]);
        expect(buttons.every((button) => button.classList.contains("tn-low-profile"))).toBe(true);
        // A handler makes the card itself clickable, for its default action.
        expect(card.querySelector(".notification-card-main.is-clickable")).not.toBeNull();
        await act(async () => buttons[1].click());
        expect(fakePort.invoke).toHaveBeenCalledExactlyOnceWith(notification,
            { index: 1, id: "done" }, { actionButton: buttons[1] });
    });

    it("names each of two buttons with one ID by its place", async () => {
        const actions = [
            { id: "apply", caption: "Apply all" }, { id: "apply", caption: "Apply one" }
        ];
        fakeHost.registerHandler("spec:card");
        const notification = makeNotification({ actions, handler: "spec:card" });
        const buttons = buttonsOf(await renderCard(notification));
        expect(buttons.map((button) => button.textContent?.trim()))
            .toEqual([ "Apply all", "Apply one" ]);

        await act(async () => buttons[1].click());
        expect(fakePort.invoke).toHaveBeenCalledExactlyOnceWith(notification,
            { index: 1, id: "apply" }, { actionButton: buttons[1] });
    });

    it("shows the item picker that its handler asks for beside the pressed button, until a pick, "
        + "a second press or the card goes", async () => {
        const dialogPick = vi.spyOn(dialog, "pickSingleItem").mockResolvedValue(null);
        fakeHost.registerHandler("spec:card");
        const notification = makeNotification({
            actions: [ { id: "snooze", caption: "Snooze" } ], handler: "spec:card"
        });
        const card = await renderCard(notification);
        const [ button ] = buttonsOf(card);
        const isPickerOpen = () => button.classList.contains("is-picker-open")
            && button.getAttribute("aria-expanded") === "true";

        const picked = await openPicker(button);
        const popup = shownPopup();
        expect(popup.querySelector(".item-picker-item")?.textContent).toBe("5 minutes");
        expect(isPickerOpen()).toBe(true);
        await act(async () => popup.querySelector<HTMLElement>(".item-picker-item")?.click());
        expect(await picked.answer).toEqual(DELAYS[0]);
        expect(document.querySelector(".item-picker-popup")).toBeNull();
        expect(isPickerOpen()).toBe(false);

        // A second press of the button closes the picker, as it does a dropdown, and runs nothing.
        const closed = await openPicker(button);
        await act(async () => button.click());
        expect(await closed.answer).toBeNull();
        expect(document.querySelector(".item-picker-popup")).toBeNull();
        expect(isPickerOpen()).toBe(false);
        expect(fakePort.invoke).not.toHaveBeenCalled();

        // A second ask of a handler takes the place of the first.
        const first = await openPicker(button);
        const second = pickItemForAction(button, { items: [ DELAYS[1] ] });
        await act(async () => {});
        expect(await first.answer).toBeNull();
        expect([ ...shownPopup().querySelectorAll(".item-picker-item") ]
            .map(({ textContent }) => textContent)).toEqual([ DELAYS[1].caption ]);
        await act(async () =>
            shownPopup().querySelector<HTMLElement>(".item-picker-item")?.click());
        expect(await second).toEqual(DELAYS[1]);
        expect(document.querySelector(".item-picker-popup")).toBeNull();

        // The picker goes with the card, and a later ask gets the dialog.
        const unanswered = await openPicker(button);
        const container = card.parentElement;
        if (!container) {
            throw new Error("The card has no container.");
        }
        act(() => render(null, container));
        expect(await unanswered.answer).toBeNull();
        expect(document.querySelector(".item-picker-popup")).toBeNull();
        expect(dialogPick).not.toHaveBeenCalled();
        await pickItemForAction(button, { items: DELAYS });
        expect(dialogPick).toHaveBeenCalledExactlyOnceWith({ items: DELAYS });
    });

    it("shows no buttons of a built-in handler on a notification not built in", async () => {
        fakeHost.registerHandler("trilium:spec");
        const actions = [ { id: "install", caption: "Install" } ];
        const script = buildNote({ title: "Impostor" });
        const foreign = await renderCard(makeNotification({
            id: "trilium:update", producer: `script:${script.noteId}`, handler: "trilium:spec",
            actions
        }));
        expect(buttonsOf(foreign)).toEqual([]);
        expect(foreign.querySelector(".notification-card-main.is-clickable")).toBeNull();

        const own = await renderCard(makeNotification({
            id: "trilium:update", producer: "trilium:spec", handler: "trilium:spec", actions
        }));
        expect(buttonsOf(own).map((button) => button.textContent?.trim())).toEqual([ "Install" ]);
    });

    it("offers a persistent one without a handler to dismiss anyway, once confirmed", async () => {
        const dismiss = fakePort.dismiss;
        const note = buildNote({ title: "Linked" });
        const notification = makeNotification({
            type: "persistent", handler: "spec:missing", link: `#root/${note.noteId}`
        });
        const card = await renderCard(notification);
        const offer = () => buttonsOf(card).find((button) =>
            button.textContent?.includes("notifications.dismiss-anyway"));

        await act(async () => offer()?.click());
        const confirmation = card.querySelector<HTMLElement>(".notification-card-confirmation");
        expect(confirmation?.textContent).toContain("notifications.dismiss-anyway-confirm");
        // A click on its text opens nothing.
        await act(async () => confirmation?.querySelector("span")?.click());
        expect(fakePort.invoke).not.toHaveBeenCalled();
        const cancel = card.querySelector<HTMLButtonElement>(
            ".notification-card-confirmation .btn-secondary");
        expect(cancel?.textContent).toContain("confirm.cancel");
        await act(async () => cancel?.click());
        expect(card.querySelector(".notification-card-confirmation")).toBeNull();
        expect(dismiss).not.toHaveBeenCalled();

        await act(async () => offer()?.click());
        const confirm = card.querySelector<HTMLButtonElement>(
            ".notification-card-confirmation .btn-primary");
        expect(confirm?.textContent).toContain("notifications.dismiss");
        // The card ignores a refusal, which the store reported.
        dismiss.mockRejectedValueOnce(new Error("not-found"));
        await act(async () => confirm?.click());
        expect(dismiss).toHaveBeenCalledExactlyOnceWith([ notification ], "force");

        // With its handler on this client, the offer stays in the context menu only.
        await act(async () => card.querySelector<HTMLButtonElement>(
            ".notification-card-confirmation .btn-secondary")?.click());
        await act(async () => fakeHost.registerHandler("spec:missing"));
        expect(offer()).toBeUndefined();
    });

    it("is described by the first line of its description, whose text stays whole", async () => {
        for (const text of [ "First line\nsecond line\nthird line", "One line" ]) {
            const card = await renderCard(makeNotification({ description: text }));
            const description = card.querySelector(".notification-card-description");
            const lead = description?.querySelector(".notification-card-description-lead");
            expect(lead?.textContent).toBe(text.split("\n")[0]);
            expect(description?.textContent).toBe(text);
            expect(lead?.id).toBeTruthy();
            expect(card.getAttribute("aria-describedby")).toBe(lead?.id);
        }
        const [ first, second ] = document.querySelectorAll(".notification-card-description-lead");
        expect(first.id).not.toBe(second.id);

        const plain = await renderCard(makeNotification());
        expect(plain.hasAttribute("aria-describedby")).toBe(false);
        const running = await renderTransientCard({ description: "3 of 4\nnotes" });
        expect(running.getAttribute("aria-describedby"))
            .toBe(running.querySelector(".notification-card-description-lead")?.id);
    });

    it("copies its message, and removes or dismisses it anyway, from its menu", async () => {
        const remove = fakePort.dismiss;
        const note = buildNote({ title: "Dentist" });
        const standard = makeNotification({
            title: undefined, noteId: note.noteId, description: "At 10"
        });
        const card = await renderCard(standard);
        await vi.waitFor(() => expect(card.querySelector(".notification-card-title")?.textContent)
            .toBe("Dentist"));
        const [ copyItem, separator, removeItem ] = openMenu(card);
        expect(copyItem.title).toBe("notifications.copy-message");
        expect(copyItem.uiIcon).toBe("bx bx-copy");
        pick(copyItem);
        expect(copyTextWithToast).toHaveBeenCalledExactlyOnceWith("Dentist\n\nAt 10");
        expect(separator).toEqual({ kind: "separator" });
        expect(removeItem.title).toBe("notifications.remove");
        remove.mockRejectedValueOnce(new Error("not-found"));
        pick(removeItem);
        expect(remove).toHaveBeenCalledExactlyOnceWith([ standard ], "user");

        const persistent = await renderCard(makeNotification({ type: "persistent" }));
        const items = openMenu(persistent);
        expect(items.map(({ title }) => title)).toEqual([
            "notifications.copy-message", undefined, "notifications.dismiss-anyway"
        ]);
        await act(async () => pick(items[2]));
        expect(persistent.querySelector(".notification-card-confirmation")).not.toBeNull();
    });
});

describe("NotificationCard with render hooks", () => {
    const removers: (() => void)[] = [];
    const hooked = (overrides: Partial<TriliumNotification> = {}) =>
        makeNotification({ handler: "spec:card", ...overrides });

    /** Registers a hook of the cards of `hooked()`, until the end of the spec. */
    function register(
        render: NotificationRenderHook["render"],
        overrides: Partial<NotificationRenderHook> = {}
    ) {
        const remove = notificationStore.registerRenderHook({
            name: `spec:hook-${removers.length}`, filter: { handler: "spec:card" }, render,
            ...overrides
        });
        removers.push(remove);
        return remove;
    }

    afterEach(() => {
        for (const remove of removers.splice(0)) {
            remove();
        }
    });

    it("shows the text, the icon, the progress and the classes of a hook, and its own buttons, "
        + "state and info line", async () => {
        fakeHost.registerHandler("spec:card");
        const notification = hooked({
            description: "Due on Friday", attentionLevel: "high", category: "reminder",
            actions: [ { id: "pay", caption: "Pay", icon: "bx bx-check" } ]
        });
        const plain = await renderCard(notification);
        register(({ rendition }) => ({
            title: `${rendition.title} \u{202E}today`,
            description: `${rendition.description}\nin 2 days`, icon: "bx bx-star",
            progress: 0.75, progressLabel: "3 of 4", titleClass: "is-late",
            descriptionClass: "is-late is-far"
        }));
        const card = await renderCard(notification);

        const title = card.querySelector(".notification-card-title");
        expect(title?.textContent).toBe("Backup finished [U+202E]today");
        expect(title?.className).toBe("notification-card-title is-late");
        const description = card.querySelector(".notification-card-description");
        expect(description?.textContent).toBe("Due on Friday\nin 2 days");
        expect(description?.className).toBe("notification-card-description is-late is-far");
        expect(card.querySelector(".notification-card-icon")?.classList).toContain("bx-star");
        expect(card.querySelector(".tn-progress-bar")?.getAttribute("aria-valuenow")).toBe("0.75");
        expect(card.querySelector(".notification-card-progress span")?.textContent).toBe("3 of 4");

        expect(card.className).toBe(plain.className);
        for (const part of [ "actions", "info", "time" ]) {
            const selector = `.notification-card-${part}`;
            expect(card.querySelector(selector)?.outerHTML, part)
                .toBe(plain.querySelector(selector)?.outerHTML);
        }
        const [ button ] = buttonsOf(card);
        await act(async () => button.click());
        expect(fakePort.invoke).toHaveBeenCalledExactlyOnceWith(notification,
            { index: 0, id: "pay" }, { actionButton: button });
    });

    it("removes the description and the progress, but keeps the hint of a hidden private text",
        async () => {
            register(() => ({ description: null, progress: null }));
            const card = await renderCard(hooked({ description: "Due on Friday", progress: 0.5 }));
            expect(card.querySelector(".notification-card-description")).toBeNull();
            expect(card.querySelector(".notification-card-progress")).toBeNull();
            expect(card.hasAttribute("aria-describedby")).toBe(false);

            const sensitive = await renderCard(hooked({ sensitive: true, description: "Public" }));
            expect(sensitive.querySelector(".notification-card-description")?.textContent)
                .toBe("notifications.enter-protected-session");
            expect(sensitive.getAttribute("aria-describedby"))
                .toBe(sensitive.querySelector(".notification-card-description-lead")?.id);
        });

    it("gives a hook the hint of a hidden private text in place of an empty description",
        async () => {
            register(({ rendition }) => ({ description: `In 2 days\n${rendition.description}` }));
            const card = await renderCard(hooked({ sensitive: true }));
            expect(card.querySelector(".notification-card-description")?.textContent)
                .toBe("In 2 days\nnotifications.enter-protected-session");
        });

    it("runs its default action once for a click on a title or a description with a class",
        async () => {
            fakeHost.registerHandler("spec:card");
            register(() => ({ titleClass: "is-late", descriptionClass: "is-late" }));
            const card = await renderCard(hooked({ description: "Due on Friday" }));
            for (const [ index, part ] of [ "title", "description" ].entries()) {
                const element = card.querySelector<HTMLElement>(`.notification-card-${part}`);
                expect(element?.classList).toContain("is-late");
                await act(async () => element?.click());
                expect(fakePort.invoke).toHaveBeenCalledTimes(index + 1);
            }
        });

    it("draws again when a hook registers or goes, and gives a live one the time of the panel",
        async () => {
            const contexts: NotificationRenderContext[] = [];
            const notification = hooked();
            const card = await renderCard(notification);
            const title = () => card.querySelector(".notification-card-title")?.textContent;
            let remove = () => {};
            act(() => {
                remove = register((context) => {
                    contexts.push(context);
                    return { title: `Now ${context.nowMs}` };
                }, { isLiveOnly: true });
            });
            expect(title()).toBe(`Now ${NOW_MS}`);
            expect(contexts.at(-1)).toMatchObject({ scope: "session", notification });
            act(remove);
            expect(title()).toBe("Backup finished");
        });

    it("counts from the raise when the clock of the backend runs ahead", async () => {
        register(({ nowMs }) => ({ title: `Now ${nowMs}` }), { isLiveOnly: true });
        const card = await renderCard(hooked({ raisedAt: "2026-11-27 10:05:20.000Z" }));
        expect(card.querySelector(".notification-card-title")?.textContent)
            .toBe(`Now ${NOW_MS + 20_000}`);
        expect(card.querySelector(".notification-card-time")?.textContent)
            .toBe("a few seconds ago");
    });

    it("shows how far a due date is in place of the stored date, and copies the stored text",
        async () => {
            removers.push(notificationStore.registerRenderHook(DUE_CARD_HOOK));
            options.load({ reminderTimeZone: "UTC" });
            fakeHost.registerHandler("trilium:reminders:due");
            const captions = [ "Snooze", "Dismiss", "Mark as..." ];
            const due = makeNotification({
                id: "trilium:reminders:a1", producer: "trilium:reminders",
                handler: "trilium:reminders:due", category: "reminder", type: "persistent",
                tag: "trilium:reminders:k3Jd82LmQp0x:20261125T1000",
                description: "Due on Nov 25, 2026, 10:00 AM.\nCall first",
                actions: captions.map((caption) => ({ id: caption, caption }))
            });
            const card = await renderCard(due);
            expect(buttonsOf(card).map((button) => button.textContent?.trim())).toEqual(captions);
            const description = card.querySelector(".notification-card-description");
            expect(description?.textContent)
                .toBe("reminders.overdue_since_date\nCall first");
            expect(description?.className)
                .toBe("notification-card-description reminder-overdue");
            const lead = description?.querySelector(".notification-card-description-lead");
            expect(lead?.textContent).toBe("reminders.overdue_since_date");
            expect(card.getAttribute("aria-describedby")).toBe(lead?.id);

            const [ copyItem ] = openMenu(card);
            copyTextWithToast.mockClear();
            pick(copyItem);
            expect(copyTextWithToast).toHaveBeenCalledExactlyOnceWith(
                "Backup finished\n\nDue on Nov 25, 2026, 10:00 AM.\nCall first");

            // A note that was protected after the raise leaves no public text.
            const hidden = await renderCard({ ...due, sensitive: true, description: undefined });
            expect(hidden.querySelector(".notification-card-description")?.textContent)
                .toBe("reminders.overdue_since_date\nnotifications.enter-protected-session");
        });

    it("shows a transient notification through the hooks, and copies the stored text", async () => {
        register(({ nowMs }) => ({ title: `Now ${nowMs}`, description: "In 5 minutes" }),
            { isLiveOnly: true });
        const running = await renderTransientCard({ handler: "spec:card" });
        expect(running.querySelector(".notification-card-title")?.textContent)
            .toBe(`Now ${NOW_MS}`);

        const card = await renderCard(hooked({ description: "Due on Friday" }));
        const [ copyItem ] = openMenu(card);
        copyTextWithToast.mockClear();
        pick(copyItem);
        expect(copyTextWithToast)
            .toHaveBeenCalledExactlyOnceWith("Backup finished\n\nDue on Friday");
    });
});

describe("NotificationCard with the keyboard", () => {
    it("is an item of the list that takes the focus, named by its title", async () => {
        const card = await renderCard(makeNotification());

        expect(card.dataset.listItem).toBeDefined();
        expect(card.tabIndex).toBe(0);
        expect(card.getAttribute("role")).toBe("article");
        const titleId = card.getAttribute("aria-labelledby");
        expect(titleId && document.getElementById(titleId)?.textContent).toBe("Backup finished");
        expect(card.querySelector(".notification-card-main")?.hasAttribute("tabindex")).toBe(false);
    });

    it("marks itself read with Space, once", async () => {
        const note = buildNote({ title: "Linked" });
        const unread = makeNotification({ state: "seen", link: `#root/${note.noteId}` });
        expect(await press(await renderCard(unread), " ")).toBe(true);
        expect(fakePort.setState).toHaveBeenCalledExactlyOnceWith([ unread ], "read");
        expect(fakePort.invoke).not.toHaveBeenCalled();

        // On a read one, Space does nothing, not even scroll the list.
        const read = await renderCard(makeNotification({ state: "read" }));
        expect(await press(read, " ")).toBe(true);
        expect(fakePort.setState).toHaveBeenCalledOnce();
    });

    it("removes itself with Delete, from a button too, but not with a held key", async () => {
        fakeHost.registerHandler("spec:card");
        const notification = makeNotification({
            actions: [ { id: "open", caption: "Open" } ], handler: "spec:card"
        });
        const card = await renderCard(notification);

        expect(await press(card, "Delete", { repeat: true })).toBe(true);
        expect(fakePort.dismiss).not.toHaveBeenCalled();
        // The card ignores a refusal, which the store reported.
        fakePort.dismiss.mockRejectedValueOnce(new Error("not-found"));
        await press(card, "Delete");
        expect(fakePort.dismiss).toHaveBeenCalledExactlyOnceWith([ notification ], "user");
        await press(buttonsOf(card)[0], "Delete");
        expect(fakePort.dismiss).toHaveBeenCalledTimes(2);
    });

    it("settles the buttons of a persistent one at each Delete, and keeps it", async () => {
        fakeHost.registerHandler("spec:card");
        const card = await renderCard(makeNotification({
            type: "persistent", actions: [ { id: "snooze", caption: "Snooze" } ],
            handler: "spec:card"
        }));
        const row = card.querySelector(".notification-card-actions");
        expect(row?.classList).not.toContain("is-settling");

        for (let count = 0; count < 2; count++) {
            await press(card, "Delete");
            expect(row?.classList).toContain("is-settling");
            expect(card.classList).not.toContain("is-shaking");
            await act(async () => {
                buttonsOf(card)[0].dispatchEvent(new AnimationEvent("animationend", {
                    animationName: "notification-card-settle", bubbles: true
                }));
            });
            expect(row?.classList).not.toContain("is-settling");
        }
        expect(fakePort.dismiss).not.toHaveBeenCalled();
        expect(card.querySelector(".notification-card-confirmation")).toBeNull();
    });

    it("moves between itself, its buttons and its dot with Left and Right", async () => {
        fakeHost.registerHandler("spec:card");
        const card = await renderCard(makeNotification({
            actions: [ { id: "snooze", caption: "Snooze" }, { id: "done", caption: "Done" } ],
            handler: "spec:card"
        }));
        const [ snooze, done ] = buttonsOf(card);
        const dot = card.querySelector(".notification-read-dot");
        /** Presses the key where the focus is, and gives the element that has it afterwards. */
        const move = async (key: string) => {
            await press(document.activeElement, key);
            return document.activeElement;
        };

        card.focus();
        expect(await move("ArrowLeft")).toBe(card);
        expect(await move("ArrowRight")).toBe(snooze);
        expect(await move("ArrowRight")).toBe(done);
        expect(await move("ArrowRight")).toBe(dot);
        expect(await move("ArrowRight")).toBe(dot);
        expect(await move("ArrowLeft")).toBe(done);
        expect(await move("ArrowLeft")).toBe(snooze);
        expect(await move("ArrowLeft")).toBe(card);

        const isRtl = window.glob.isRtl;
        window.glob.isRtl = true;
        try {
            expect(await move("ArrowRight")).toBe(card);
            expect(await move("ArrowLeft")).toBe(snooze);
        } finally {
            window.glob.isRtl = isRtl;
        }
    });

    it("leaves Enter and Space to its buttons, and other keys to the page", async () => {
        const note = buildNote({ title: "Linked" });
        const card = await renderCard(makeNotification({
            type: "persistent", handler: "spec:missing", link: `#root/${note.noteId}`
        }));
        const [ offer ] = buttonsOf(card);

        expect(await press(offer, "Enter")).toBe(false);
        expect(await press(offer, " ")).toBe(false);
        expect(await press(card, "Tab")).toBe(false);
        for (const modifier of [ "ctrlKey", "altKey", "metaKey", "shiftKey" ]) {
            expect(await press(card, "Enter", { [modifier]: true })).toBe(false);
            expect(await press(card, "Delete", { [modifier]: true })).toBe(false);
        }
        expect(fakePort.invoke).not.toHaveBeenCalled();
        expect(fakePort.setState).not.toHaveBeenCalled();
        expect(card.querySelector(".is-settling")).toBeNull();
    });

    it("takes the focus back when the button that has it goes away", async () => {
        const card = await renderCard(makeNotification({ type: "persistent" }));
        const [ offer ] = buttonsOf(card);
        offer.focus();
        await act(async () => offer.click());
        expect(offer.isConnected).toBe(false);
        expect(document.activeElement).toBe(card);

        const [ , cancel ] = buttonsOf(card);
        cancel.focus();
        await act(async () => cancel.click());
        expect(cancel.isConnected).toBe(false);
        expect(document.activeElement).toBe(card);

        // The focus stays where it is outside the card.
        card.blur();
        await act(async () => buttonsOf(card)[0].click());
        expect(document.activeElement).toBe(document.body);
    });
});

describe("TransientNotificationCard", () => {
    it("takes the focus and Enter, and has nothing to mark read or remove", async () => {
        const note = buildNote({ title: "Linked" });
        const card = await renderTransientCard({ noteId: note.noteId });
        expect(card.dataset.listItem).toBeDefined();
        expect(card.tabIndex).toBe(0);

        expect(await press(card, " ")).toBe(true);
        expect(await press(card, "Delete")).toBe(true);
        expect(fakePort.setState).not.toHaveBeenCalled();
        expect(fakePort.dismiss).not.toHaveBeenCalled();
        expect(fakePort.invoke).not.toHaveBeenCalled();
        await press(card, "Enter");
        expect(fakePort.invoke).toHaveBeenCalledOnce();
    });

    it("shows an operation with its progress, without a time or a dot", async () => {
        const card = await renderTransientCard();
        expect(card.dataset.transientId).toBe("spec-transient");
        expect(card.querySelector(".notification-card-title")?.textContent).toBe("Importing");
        expect(card.querySelector(".tn-progress-bar")?.getAttribute("aria-valuenow"))
            .toBe("0.25");
        expect(card.querySelector(".notification-card-time")).toBeNull();
        expect(card.querySelector(".notification-read-dot")).toBeNull();
        // Its info line has only its source, and a built-in one has no info line.
        expect(card.querySelector(".notification-card-info")?.textContent)
            .toBe("notifications.source-client");
        const builtIn = await renderTransientCard({ producer: "trilium:import" });
        expect(builtIn.querySelector(".notification-card-info")).toBeNull();
    });

    it("names the ETAPI token that shows it, or ETAPI without a name", async () => {
        const sourceOf = async (overrides: Partial<TransientNotification>) =>
            (await renderTransientCard(overrides))
                .querySelector(".notification-card-source")?.textContent;

        expect(await sourceOf({ producer: "etapi:aBcD1234EfGh", etapiTokenName: "Photo import" }))
            .toBe("notifications.source-etapi: Photo import");
        expect(await sourceOf({ producer: "etapi" })).toBe("notifications.source-etapi-unnamed");
    });
});

/** Runs an item of the last menu as the context menu does: its own handler, then the menu's. */
function pick(item: MenuCommandItem<never>) {
    const menu = vi.mocked(contextMenu.show).mock.lastCall?.[0];
    if (!menu) {
        throw new Error("No menu was opened");
    }
    const e = new MouseEvent("click");
    item.handler?.(item, e);
    menu.selectMenuItemHandler(item as never, e);
}
