/**
 * @module
 *
 * Fixed cases of render hooks. The specs of the rules, of the window that answers for a system
 * notification and of the main process that asks for it read the same cases, so that a card and a
 * system notification show the same.
 */
import type {
    NotificationRenderPatch, NotificationRendition
} from "./notification_render_hooks.js";

/** What hooks make of a base, on a surface that shows no classes. */
export interface NotificationRenderFixture {
    name: string;
    base: NotificationRendition;
    /** What each hook returns, in the order of the hooks. */
    patches: NotificationRenderPatch[];
    /** Whether the last patch is refused. */
    isLastRefused?: boolean;
    /** What a window answers to the main process. */
    answer: NotificationRenderPatch | null;
    /** What the main process shows. */
    rendition: NotificationRendition;
}

const REPORT: NotificationRendition = {
    title: "Copy of the archive", description: "Files of June", icon: "bx bx-copy",
    progress: 0.6, progressLabel: "File 6 of 10"
};
const WITHOUT_DETAILS: NotificationRendition = { title: REPORT.title, icon: REPORT.icon };
/** A base of 8,200 bytes, which is over the limit of a rendition. */
const LARGE: NotificationRendition = {
    title: "X", description: "d".repeat(8150), icon: "bx bx-bell"
};
/** A base with the title of a note, which no check of a raise measures. */
const LONG_TITLE: NotificationRendition = { title: "t".repeat(16_500), icon: "bx bx-bell" };

export const NOTIFICATION_RENDER_FIXTURES: NotificationRenderFixture[] = [
    {
        name: "another title, description, icon, progress and label",
        base: REPORT,
        patches: [ {
            title: "Copy of the archive, 4 files left", description: "Files of June\nand July",
            icon: "bx bx-loader", progress: 0.65, progressLabel: "File 7 of 10"
        } ],
        answer: {
            title: "Copy of the archive, 4 files left", description: "Files of June\nand July",
            icon: "bx bx-loader", progress: 0.65, progressLabel: "File 7 of 10"
        },
        rendition: {
            title: "Copy of the archive, 4 files left", description: "Files of June\nand July",
            icon: "bx bx-loader", progress: 0.65, progressLabel: "File 7 of 10"
        }
    },
    {
        name: "a hook that removes the description, the progress and the label",
        base: REPORT,
        patches: [ { description: null, progress: null, progressLabel: null } ],
        answer: { description: null, progress: null, progressLabel: null },
        rendition: WITHOUT_DETAILS
    },
    {
        name: "a hook that changes the title after another one removed the rest",
        base: REPORT,
        patches: [ { description: "", progress: null, progressLabel: null }, { title: "Copy" } ],
        answer: { title: "Copy", description: null, progress: null, progressLabel: null },
        rendition: { ...WITHOUT_DETAILS, title: "Copy" }
    },
    {
        name: "a hook that adds a progress with its label",
        base: WITHOUT_DETAILS,
        patches: [ { progress: -1, progressLabel: "Waiting" } ],
        answer: { progress: -1, progressLabel: "Waiting" },
        rendition: { ...WITHOUT_DETAILS, progress: -1, progressLabel: "Waiting" }
    },
    {
        name: "a hook that changes nothing",
        base: REPORT,
        patches: [ { title: REPORT.title, description: undefined } ],
        answer: null,
        rendition: REPORT
    },
    {
        name: "classes alone",
        base: REPORT,
        patches: [ { titleClass: "is-late", descriptionClass: "is-late" } ],
        answer: null,
        rendition: REPORT
    },
    {
        name: "a base over the limit with a title of the same length",
        base: LARGE,
        patches: [ { title: "Y" } ],
        answer: { title: "Y" },
        rendition: { ...LARGE, title: "Y" }
    },
    {
        name: "a base over the limit with a title of the same length and a class",
        base: LARGE,
        patches: [ { title: "Y", titleClass: "is-late" } ],
        answer: { title: "Y" },
        rendition: { ...LARGE, title: "Y" }
    },
    {
        name: "a base over the limit with a shorter description",
        base: LARGE,
        patches: [ { description: "Short" } ],
        answer: { description: "Short" },
        rendition: { ...LARGE, description: "Short" }
    },
    {
        name: "a base over the limit with a longer title",
        base: LARGE,
        patches: [ { title: "XY" } ],
        isLastRefused: true,
        answer: null,
        rendition: LARGE
    },
    {
        name: "the long title of a note, changed to one of the same length",
        base: LONG_TITLE,
        patches: [ { title: "T".repeat(16_500) } ],
        answer: { title: "T".repeat(16_500) },
        rendition: { ...LONG_TITLE, title: "T".repeat(16_500) }
    },
    {
        name: "the long title of a note with another icon",
        base: LONG_TITLE,
        patches: [ { icon: "bx bx-star" } ],
        answer: { icon: "bx bx-star" },
        rendition: { ...LONG_TITLE, icon: "bx bx-star" }
    }
];
