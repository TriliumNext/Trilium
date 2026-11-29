import { expect, type Locator, type Page, test } from "@playwright/test";

import App from "../support/app";

/**
 * A calendar event opened from the quick-edit popup must paint above that dialog.
 * The popover is portaled to the body, so a z-index tie with the modal backdrop
 * leaves the card under the dialog (#12777).
 */
test("Calendar event popover opens above the quick-edit popup", async ({ page, context }) => {
    test.setTimeout(60_000);
    const app = new App(page, context);
    await app.goto();

    const { calendarId, eventId } = await createCurrentCalendar(page);
    await openQuickEdit(page, calendarId);

    const dialog = page.locator(".modal.popup-editor-dialog.show");
    await expect(dialog).toBeVisible();
    const chip = dialog.locator(`[data-event-note-id="${eventId}"]`);
    await expect(chip).toBeVisible({ timeout: 20_000 });
    await chip.click();

    const popover = page.locator(".calendar-event-popover");
    await expect(popover).toBeVisible();

    const hit = await elementAtPopoverCenter(popover, dialog);
    expect(hit.inPopover, `elementFromPoint(${hit.x}, ${hit.y}) hit ${hit.desc}`).toBe(true);
});

test("An existing event card stays below Quick edit opened from its menu", async ({ page, context }) => {
    test.setTimeout(60_000);
    const app = new App(page, context);
    await app.goto();
    const { calendarId, eventId } = await createCurrentCalendar(page);
    const card = await openEventCard(page, calendarId, eventId);

    await card.locator(".tn-embedded-note-more button").click();
    await page.getByText("Quick edit", { exact: true }).click();

    const dialog = page.locator(".popup-editor-dialog.show");
    await expect(dialog).toBeVisible();
    await expect(page.locator("body")).toHaveClass(/\bpopup-editor-open\b/);
    await expectCardBelowDialog(card, dialog);
});

test("A stacked Quick edit raises only its own calendar event card", async ({ page, context }) => {
    test.setTimeout(60_000);
    const app = new App(page, context);
    await app.goto();
    const { calendarId, eventId } = await createCurrentCalendar(page);
    const card = await openEventCard(page, calendarId, eventId);
    await page.evaluate(() => {
        (window as any).glob.appContext.triggerCommand("showOptions", { section: "_optionsAppearance" });
    });
    await expect(page.locator(".options-dialog.show")).toBeVisible();
    await openQuickEdit(page, calendarId);

    const dialog = page.locator(".popup-editor-dialog.show");
    await expect(dialog).toBeVisible();
    await expect(page.locator("body")).toHaveClass(/\bpopup-editor-stacked\b/);
    await expectCardBelowDialog(card, dialog);

    await dialog.locator(`[data-event-note-id="${eventId}"]`).click();
    const popupCard = page.locator(".calendar-event-popover").last();
    await expect(page.locator(".calendar-event-popover")).toHaveCount(2);
    await expect(popupCard).toBeVisible();
    const hit = await elementAtPopoverCenter(popupCard, dialog);
    expect(hit.inPopover, `elementFromPoint(${hit.x}, ${hit.y}) hit ${hit.desc}`).toBe(true);
});

async function openEventCard(page: Page, calendarId: string, eventId: string) {
    await page.evaluate(noteId => { location.hash = `#root/${noteId}`; }, calendarId);
    await page.locator(`[data-event-note-id="${eventId}"]`).click();
    const card = page.locator(".calendar-event-popover").first();
    await expect(card).toBeVisible();
    return card;
}

async function openQuickEdit(page: Page, noteId: string) {
    await page.evaluate((noteId) => {
        (window as any).glob.appContext.triggerCommand("openInPopup", { noteIdOrPath: noteId });
    }, noteId);
}

async function expectCardBelowDialog(card: Locator, dialog: Locator) {
    const dialogLayer = await dialog.evaluate(el => Number(getComputedStyle(el).zIndex));
    await expect.poll(() => card.evaluate(el => Number(getComputedStyle(el).zIndex))).toBeLessThan(dialogLayer);
}

async function createCurrentCalendar(page: Page) {
    const suffix = Date.now().toString(36);
    const startDate = await page.evaluate(() => {
        const now = new Date();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        return `${now.getFullYear()}-${month}-15`;
    });
    return createCalendar(page, `Calendar ${suffix}`, `Fair ${suffix}`, startDate);
}

async function createCalendar(
    page: Page, calendarTitle: string, eventTitle: string, startDate: string
) {
    return page.evaluate(async ({ calendarTitle, eventTitle, startDate }) => {
        const headers = {
            "content-type": "application/json",
            "x-csrf-token": (window as any).glob.csrfToken
        };
        const calendarResponse = await fetch("/api/notes/root/children?target=into", {
            method: "POST",
            headers,
            body: JSON.stringify({ title: calendarTitle, content: "", type: "book" })
        });
        if (!calendarResponse.ok) {
            throw new Error(`Creating the calendar failed (status=${calendarResponse.status})`);
        }
        const calendar = await calendarResponse.json();
        const calendarId = calendar.note.noteId as string;

        const eventResponse = await fetch(`/api/notes/${calendarId}/children?target=into`, {
            method: "POST",
            headers,
            body: JSON.stringify({ title: eventTitle, content: "", type: "text" })
        });
        if (!eventResponse.ok) {
            throw new Error(`Creating the event failed (status=${eventResponse.status})`);
        }
        const event = await eventResponse.json();
        const eventId = event.note.noteId as string;

        for (const attribute of [
            { noteId: calendarId, name: "viewType", value: "calendar" },
            { noteId: eventId, name: "startDate", value: startDate }
        ]) {
            const response = await fetch(`/api/notes/${attribute.noteId}/attributes`, {
                method: "POST",
                headers,
                body: JSON.stringify({
                    type: "label", name: attribute.name, value: attribute.value
                })
            });
            if (!response.ok) {
                throw new Error(`Setting #${attribute.name} failed (status=${response.status})`);
            }
        }

        return { calendarId, eventId };
    }, { calendarTitle, eventTitle, startDate });
}

/**
 * The center of the popover when that center lies on the dialog, otherwise the nearest
 * point inside both. A miss is the dialog (or its backdrop) painted over the card.
 */
async function elementAtPopoverCenter(
    popover: Locator,
    dialog: Locator
) {
    const popBox = await popover.boundingBox();
    const dialogBox = await dialog.boundingBox();
    if (!popBox || !dialogBox) {
        throw new Error("The popover or the quick-edit dialog has no box");
    }

    const cx = popBox.x + popBox.width / 2;
    const cy = popBox.y + popBox.height / 2;
    let x = cx;
    let y = cy;
    const inside = (
        px: number, py: number,
        box: { x: number; y: number; width: number; height: number }
    ) => px >= box.x && px <= box.x + box.width && py >= box.y && py <= box.y + box.height;
    if (!inside(cx, cy, dialogBox)) {
        const clampedX = Math.min(
            Math.max(cx, dialogBox.x + 2), dialogBox.x + dialogBox.width - 2);
        const clampedY = Math.min(
            Math.max(cy, dialogBox.y + 2), dialogBox.y + dialogBox.height - 2);
        if (inside(clampedX, clampedY, popBox)) {
            x = clampedX;
            y = clampedY;
        }
    }

    return popover.evaluate((card, { x, y }) => {
        const el = document.elementFromPoint(x, y);
        const desc = el
            ? `${el.tagName}.${String(el.className).slice(0, 120)}`
            : "null";
        return { x, y, inPopover: card.contains(el), desc };
    }, { x, y });
}
