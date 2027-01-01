import "./LibraryBrowser.css";

import { loadLibraryFromBlob } from "@excalidraw/excalidraw";
import { CANVAS_LIBRARY_MIME } from "@triliumnext/commons/src/lib/notes.js";
import { RESOURCES_NOTE_ID } from "@triliumnext/commons/src/lib/notifications.js";
import { fnv1a } from "@triliumnext/commons/src/lib/utils.js";
import { type ComponentChildren, Fragment, type RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Trans } from "react-i18next";

import appContext from "../../../components/app_context";
import froca from "../../../services/froca";
import { getCurrentLanguage, t } from "../../../services/i18n";
import noteCreate from "../../../services/note_create";
import Button from "../../react/Button";
import { useTriliumEvent } from "../../react/hooks/events";
import LoadingSpinner from "../../react/LoadingSpinner";
import Modal from "../../react/Modal";
import NoItems from "../../react/NoItems";
import SettingsSearch from "../options/components/SettingsSearch";

/** Where Excalidraw's public libraries are published, with `libraries.json` as their catalog. */
export const LIBRARIES_URL = "https://libraries.excalidraw.com";

interface LibraryBrowserProps {
    show: boolean;
    onHidden(): void;
}

/** A library of the catalog, as `libraries.json` lists it. */
export interface CatalogLibrary {
    name: string;
    description: string;
    authors: { name: string; url?: string }[];
    /** The path of the `.excalidrawlib` file, under `libraries/`, which tells libraries apart. */
    source: string;
    /** The path of the preview image, under `libraries/`. */
    preview: string;
    /** The day the library was published, as `YYYY-MM-DD`. */
    created: string;
    /** The day the library was last updated, as `YYYY-MM-DD`. */
    updated: string;
    /** How many times the library was downloaded, from `stats.json`, which lacks some libraries. */
    downloads?: number;
}

type CatalogState =
    | { status: "loading" }
    | { status: "failed" }
    | { status: "loaded"; libraries: CatalogLibrary[] };

/**
 * The public libraries of Excalidraw, listed from their catalog, each saved as a library file that
 * every canvas offers. The canvas keeps it mounted, so the catalog loads at the first opening, or
 * again after a failure.
 */
export default function LibraryBrowser({ show, onHidden }: LibraryBrowserProps) {
    const [ catalog, setCatalog ] = useState<CatalogState>({ status: "loading" });
    const [ search, setSearch ] = useState("");
    const savedNoteIds = useSavedNoteIds(show && catalog.status === "loaded"
        ? catalog.libraries : NO_LIBRARIES);
    const modalRef = useRef<HTMLDivElement>(null);
    useKeepSidebarOpen(modalRef);

    useEffect(() => {
        if (!show) return;
        setSearch("");
        if (catalog.status !== "loaded") {
            void load();
        }
    }, [ show ]);

    async function load() {
        setCatalog({ status: "loading" });
        try {
            setCatalog({ status: "loaded", libraries: await loadCatalog() });
        } catch (e) {
            console.error("Could not load the catalog of Excalidraw libraries", e);
            setCatalog({ status: "failed" });
        }
    }

    const shownLibraries = useMemo(
        () => (catalog.status === "loaded" ? filterLibraries(catalog.libraries, search) : []),
        [ catalog, search ]
    );

    return (
        <Modal
            className="excalidraw-libraries-dialog"
            title={t("canvas.library_browser.title")}
            customTitleBarButtons={[ {
                title: t("canvas.library_browser.manage"),
                iconClassName: "bx-cog",
                onClick: () => void appContext.triggerCommand("showOptions", {
                    section: "_optionsContentManager"
                })
            } ]}
            size="lg"
            scrollable
            show={show}
            onHidden={onHidden}
            modalRef={modalRef}
            portal
            header={catalog.status === "loaded" && (
                <SettingsSearch
                    placeholder={t("canvas.library_browser.search")}
                    query={search}
                    onChange={setSearch}
                />
            )}
            footer={(
                <span className="excalidraw-libraries-source">
                    <Trans
                        i18nKey="canvas.library_browser.source"
                        components={{
                            // Not `link`, which `Trans`'s parser reads as the void element.
                            Link: <ExternalLink href={LIBRARIES_URL} />
                        }}
                    />
                </span>
            )}
        >
            {catalog.status === "loading" && <LoadingSpinner />}
            {catalog.status === "failed" && (
                <NoItems icon="bx bx-error-circle" text={t("canvas.library_browser.load_failed")}>
                    <Button text={t("canvas.library_browser.retry")} onClick={() => void load()} />
                </NoItems>
            )}
            {catalog.status === "loaded" && !shownLibraries.length && (
                <NoItems icon="bx bx-search" text={t("canvas.library_browser.no_results")} />
            )}
            {shownLibraries.length > 0 && (
                <ul className="excalidraw-libraries-list">
                    {shownLibraries.map((library) => (
                        <LibraryRow
                            key={library.source}
                            library={library}
                            isAdded={savedNoteIds.has(getLibraryNoteId(library))}
                            onAdd={() => saveLibrary(library)}
                        />
                    ))}
                </ul>
            )}
        </Modal>
    );
}

const NO_LIBRARIES: CatalogLibrary[] = [];

/** The IDs of the notes that `libraries` are saved in, wherever the user has moved these notes. */
function useSavedNoteIds(libraries: CatalogLibrary[]) {
    const [ savedNoteIds, setSavedNoteIds ] = useState<ReadonlySet<string>>(new Set());
    const noteIds = useMemo(() => new Set(libraries.map(getLibraryNoteId)), [ libraries ]);

    async function refresh() {
        const notes = await froca.getNotes([ ...noteIds ], true);
        setSavedNoteIds(new Set(notes.map(({ noteId }) => noteId)));
    }

    useEffect(() => void refresh(), [ noteIds ]);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getBranchRows().some(({ noteId }) => noteId && noteIds.has(noteId))) {
            void refresh();
        }
    });

    return savedNoteIds;
}

/**
 * Keeps the library sidebar, which the dialog is opened from, open while the dialog is used: the
 * sidebar closes on a click outside it, which Excalidraw's `useOutsideClick()` skips inside
 * `[data-prevent-outside-click]`, and on Escape, which reaches its listener on `document`.
 */
function useKeepSidebarOpen(modalRef: RefObject<HTMLDivElement | null>) {
    useEffect(() => {
        const modal = modalRef.current;
        if (!modal) return;

        modal.setAttribute("data-prevent-outside-click", "");
        const stopEscape = (e: KeyboardEvent) => {
            if (e.key === "Escape") e.stopPropagation();
        };
        modal.addEventListener("keydown", stopEscape);
        return () => modal.removeEventListener("keydown", stopEscape);
    }, [ modalRef ]);
}

function LibraryRow({ library, isAdded, onAdd }: {
    library: CatalogLibrary;
    isAdded: boolean;
    onAdd(): Promise<void>;
}) {
    const [ isAdding, setAdding ] = useState(false);
    const [ hasFailed, setFailed ] = useState(false);

    return (
        <li className="excalidraw-library">
            <img
                className="excalidraw-library-preview"
                src={`${LIBRARIES_URL}/libraries/${library.preview}`}
                alt=""
                loading="lazy"
            />
            <div className="excalidraw-library-info">
                <strong>{library.name}</strong>
                <span className="excalidraw-library-details">
                    <span>
                        <Trans
                            i18nKey="canvas.library_browser.by"
                            components={{ authors: <Authors authors={library.authors} /> }}
                        />
                    </span>
                    {library.downloads !== undefined && (
                        <span className="excalidraw-library-downloads">
                            <span className="bx bx-download" aria-hidden="true" />
                            {t("canvas.library_browser.downloads", {
                                count: library.downloads,
                                formatted: library.downloads.toLocaleString(getCurrentLanguage())
                            })}
                        </span>
                    )}
                    <LibraryDates library={library} />
                </span>
                <p>{library.description}</p>
                {hasFailed && (
                    <span className="excalidraw-library-error">
                        {t("canvas.library_browser.add_failed")}
                    </span>
                )}
            </div>
            <Button
                size="small"
                icon={isAdded ? "bx bx-check" : "bx bx-plus"}
                text={isAdded ? t("canvas.library_browser.added") : t("canvas.library_browser.add")}
                disabled={isAdded || isAdding}
                onClick={async () => {
                    setAdding(true);
                    setFailed(false);
                    try {
                        await onAdd();
                    } catch (e) {
                        console.error(`Could not add the library '${library.source}'`, e);
                        setFailed(true);
                    } finally {
                        setAdding(false);
                    }
                }}
            />
        </li>
    );
}

/** The authors of a library, each a link to the page the catalog gives, as on the site. */
function Authors({ authors }: { authors: CatalogLibrary["authors"] }) {
    return (
        <>
            {authors.map(({ name, url }, index) => (
                <Fragment key={index}>
                    {index > 0 && ", "}
                    {url && isWebUrl(url)
                        ? <ExternalLink href={url}>{name}</ExternalLink>
                        : name}
                </Fragment>
            ))}
        </>
    );
}

/** When the library was published, and updated if that is another day. */
function LibraryDates({ library }: { library: CatalogLibrary }) {
    const { created, updated } = library;
    return (
        <>
            <span>{t("canvas.library_browser.created", { date: formatDay(created) })}</span>
            {updated !== created && (
                <span>{t("canvas.library_browser.updated", { date: formatDay(updated) })}</span>
            )}
        </>
    );
}

/** A link to a page of another site, opened in a new tab. */
function ExternalLink({ href, children }: { href: string; children?: ComponentChildren }) {
    return (
        <a className="tn-link external" href={href} target="_blank" rel="noopener noreferrer">
            {children}
        </a>
    );
}

/** Whether `url` is a web page, which an author link can open, unlike a `javascript:` one. */
function isWebUrl(url: string) {
    try {
        return [ "http:", "https:" ].includes(new URL(url).protocol);
    } catch {
        return false;
    }
}

/** The day `day` (`YYYY-MM-DD`) in the language of the app, as that day wherever the user is. */
function formatDay(day: string) {
    return new Intl.DateTimeFormat(getCurrentLanguage(), { dateStyle: "medium", timeZone: "UTC" })
        .format(new Date(day));
}

/** The catalog, the latest updated libraries first. */
async function loadCatalog() {
    const [ libraries, stats ] = await Promise.all([
        fetchJson<CatalogLibrary[]>(`${LIBRARIES_URL}/libraries.json`),
        // The counts are a detail: without them the list still shows.
        fetchJson<LibraryStats>(`${LIBRARIES_URL}/stats.json`).catch((e: unknown) => {
            console.warn("Could not load the download counts of Excalidraw libraries", e);
            return {} as LibraryStats;
        })
    ]);
    return libraries
        .map((library) => ({ ...library, downloads: stats[getStatsKey(library.source)]?.total }))
        .toSorted((a, b) => b.updated.localeCompare(a.updated));
}

/** The downloads of each library, by the key `getStatsKey()` gives its `source`. */
type LibraryStats = Record<string, { total: number; week: number } | undefined>;

/** The key of the library at `source` in `stats.json`, as `ada-shapes` for `ada/Shapes`. */
export function getStatsKey(source: string) {
    return source.replace(/\.excalidrawlib$/, "").replaceAll("/", "-").toLowerCase();
}

/**
 * The ID of the note that `library` is saved in, the same one on every device. It has a digest of
 * the path, because two paths can have the same readable part.
 */
export function getLibraryNoteId({ source }: Pick<CatalogLibrary, "source">) {
    const readable = source.replace(/\.excalidrawlib$/, "").replace(/\W/g, "_").slice(0, 100);
    return `canvasLibrary_${readable}_${fnv1a(source).toString(36)}`;
}

/** Saves `library` as a file note in the hidden subtree, where the Content Manager lists it. */
async function saveLibrary(library: CatalogLibrary) {
    const file = await downloadLibrary(library);
    // Fails for a file that is no library.
    await loadLibraryFromBlob(file);

    await noteCreate.createNote(RESOURCES_NOTE_ID, {
        noteId: getLibraryNoteId(library),
        title: `${library.name}.excalidrawlib`,
        type: "file",
        mime: CANVAS_LIBRARY_MIME,
        content: await file.text(),
        activate: false,
        attributes: [ {
            type: "label", name: "originalFileName", value: library.source.split("/").pop() ?? ""
        } ]
    });
}

/** Downloads the `.excalidrawlib` file of `library`. */
async function downloadLibrary(library: CatalogLibrary) {
    const response = await fetch(`${LIBRARIES_URL}/libraries/${library.source}`);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return await response.blob();
}

/** The libraries whose name, description or authors contain every word of `search`. */
export function filterLibraries(libraries: CatalogLibrary[], search: string) {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return libraries;
    return libraries.filter((library) => {
        const authors = library.authors.map(({ name }) => name);
        const text = [ library.name, library.description, ...authors ].join(" ").toLowerCase();
        return words.every((word) => text.includes(word));
    });
}

async function fetchJson<T>(url: string): Promise<T> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return await response.json() as T;
}
