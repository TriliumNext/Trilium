import "./LibraryBrowser.css";

import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import Button from "../../react/Button";
import FormTextBox from "../../react/FormTextBox";
import LoadingSpinner from "../../react/LoadingSpinner";
import Modal from "../../react/Modal";
import NoItems from "../../react/NoItems";

/** Where Excalidraw's public libraries are published, with `libraries.json` as their catalog. */
export const LIBRARIES_URL = "https://libraries.excalidraw.com";

interface LibraryBrowserProps {
    show: boolean;
    onHidden(): void;
    /** Adds the library file `library` to the canvas. */
    addLibrary(library: Blob): Promise<void>;
}

/** A library of the catalog, as `libraries.json` lists it. */
export interface CatalogLibrary {
    id: string;
    name: string;
    description: string;
    authors: { name: string; url?: string }[];
    /** The path of the `.excalidrawlib` file, under `libraries/`. */
    source: string;
    /** The path of the preview image, under `libraries/`. */
    preview: string;
    updated: string;
}

type CatalogState =
    | { status: "loading" }
    | { status: "failed" }
    | { status: "loaded"; libraries: CatalogLibrary[] };

/**
 * The public libraries of Excalidraw, listed from their catalog, each added to the canvas in place
 * of a round trip through libraries.excalidraw.com. The canvas keeps it mounted, so the catalog
 * loads at the first opening, or again after a failure.
 */
export default function LibraryBrowser({ show, onHidden, addLibrary }: LibraryBrowserProps) {
    const [ catalog, setCatalog ] = useState<CatalogState>({ status: "loading" });
    const [ search, setSearch ] = useState("");
    const [ added, setAdded ] = useState<ReadonlySet<string>>(new Set());
    const modalRef = useRef<HTMLDivElement>(null);
    useKeepSidebarOpen(modalRef);

    useEffect(() => {
        if (!show) return;
        setSearch("");
        setAdded(new Set());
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
            size="lg"
            scrollable
            show={show}
            onHidden={onHidden}
            modalRef={modalRef}
            portal
            header={catalog.status === "loaded" && (
                <FormTextBox
                    className="excalidraw-libraries-search"
                    type="search"
                    placeholder={t("canvas.library_browser.search")}
                    currentValue={search}
                    onChange={setSearch}
                    autoFocus
                />
            )}
            footer={(
                <span className="excalidraw-libraries-source">
                    {t("canvas.library_browser.source")}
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
                            key={library.id}
                            library={library}
                            isAdded={added.has(library.id)}
                            onAdd={async () => {
                                await downloadLibrary(library).then(addLibrary);
                                setAdded((previous) => new Set(previous).add(library.id));
                            }}
                        />
                    ))}
                </ul>
            )}
        </Modal>
    );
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
                <span className="excalidraw-library-authors">
                    {t("canvas.library_browser.by", {
                        authors: library.authors.map(({ name }) => name).join(", ")
                    })}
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

/** The catalog, the latest updated libraries first. */
async function loadCatalog() {
    const libraries = await fetchJson<CatalogLibrary[]>(`${LIBRARIES_URL}/libraries.json`);
    return libraries.toSorted((a, b) => b.updated.localeCompare(a.updated));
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
