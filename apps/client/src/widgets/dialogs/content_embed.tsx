import "./content_embed.css";

import type { BoxSize } from "@triliumnext/commons";
import { BOX_SIZES, hasCompactContent } from "@triliumnext/commons/src/lib/content_embeds.js";
import clsx from "clsx";
import type { JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import type FNote from "../../entities/fnote";
import {
    getEmbedBoxSize, getEmbedContentInfo, loadEmbedBoxInputs
} from "../../services/content_renderer";
import froca from "../../services/froca";
import { t } from "../../services/i18n";
import { Suggestion } from "../../services/note_autocomplete";
import tree from "../../services/tree";
import Button from "../react/Button";
import { Card, OptionCardSection } from "../react/Card";
import HelpButton from "../react/HelpButton";
import { useTriliumEvent } from "../react/hooks/events";
import { useNote } from "../react/hooks/note";
import Modal from "../react/Modal";
import { suspendModalFocusTraps } from "../react/modal_focustrap";
import NoteAutocomplete, { type NoteAutocompleteHandle } from "../react/NoteAutocomplete";
import SegmentedChoice from "../react/SegmentedChoice";
import type { CKEditorApi } from "../type_widgets/text/CKEditor";

export interface ContentEmbedOpts {
    editorApi: Pick<CKEditorApi, "addContentEmbed" | "addImage">;
    /** Whether the editor can change the size of an include or an image after it is inserted. */
    sizeEditable?: boolean;
}

export default function ContentEmbedDialog() {
    const [opts, setOpts] = useState<ContentEmbedOpts>();
    const [shown, setShown] = useState(false);
    const form = useContentEmbedForm(opts);

    useTriliumEvent("showContentEmbedDialog", (newOpts) => {
        setOpts(newOpts);
        form.reset();
        setShown(true);
    });

    return (
        <Modal
            className="include-note-dialog"
            title={t("include_note.dialog_title")}
            size="lg"
            helpPageId={HELP_PAGE_ID}
            onShown={form.focus}
            onHidden={() => setShown(false)}
            onSubmit={async () => {
                if (!form.hasNote) return;
                setShown(false);
                await form.include();
            }}
            footer={<Button
                text={t("include_note.button_include")}
                keyboardShortcut="Enter"
                disabled={!form.hasNote}
            />}
            show={shown}
        >
            {form.body}
        </Modal>
    )
}

/**
 * The form of the Include note dialog in the balloon that the text editor places at the caret.
 * `onClose` closes the balloon.
 */
export function ContentEmbedBalloon({ opts, onClose }: {
    opts: ContentEmbedOpts;
    onClose(): void;
}) {
    // Lets the field take focus inside a modal, such as the quick edit popup.
    useEffect(() => suspendModalFocusTraps(), []);
    const form = useContentEmbedForm(opts);

    useEffect(() => {
        form.focus();
    }, []);

    return (
        <form
            onSubmit={(e) => {
                e.preventDefault();
                if (!form.hasNote) return;

                onClose();
                void form.include();
            }}
        >
            {form.body}
            <div className="include-note-actions">
                <HelpButton helpPage={HELP_PAGE_ID} />
                <Button
                    text={t("include_note.button_include")}
                    keyboardShortcut="Enter"
                    disabled={!form.hasNote}
                />
            </div>
        </form>
    );
}

/** The state and the fields of the Include note dialog, shared by the modal and the balloon. */
function useContentEmbedForm(opts: ContentEmbedOpts | undefined) {
    const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
    // The size chosen by hand, otherwise the one that suits the picked note.
    const [chosenBoxSize, setChosenBoxSize] = useState<BoxSize | null>(null);
    const note = useNote(suggestion?.notePath ? tree.getNoteIdFromUrl(suggestion.notePath) : null);
    useEmbedBoxInputs(note);
    const boxSize = chosenBoxSize ?? getSuitedBoxSize(note);

    const changeSuggestion = useCallback((newSuggestion: Suggestion | null) => {
        setSuggestion(newSuggestion);
        setChosenBoxSize(null);
    }, []);

    const autocompleteRef = useRef<NoteAutocompleteHandle>(null);
    const asImage = !!note && insertsAsImage(note);

    return {
        /** Whether a note is picked, which the include button needs. */
        hasNote: !!suggestion?.notePath,
        focus: () => autocompleteRef.current?.focus(),
        /** Empties the fields, for the modal opened again. */
        reset() {
            autocompleteRef.current?.clear();
            setSuggestion(null);
            setChosenBoxSize(null);
        },
        /** Includes the picked note at the selection, or inserts it as an image. */
        async include() {
            if (!suggestion?.notePath || !opts) return;
            await embedNote(suggestion.notePath, opts.editorApi, chosenBoxSize);
        },
        body: (
            <Card>
                <OptionCardSection
                    className="include-note-note" name="note" label={t("include_note.label_note")}
                >
                    <NoteAutocomplete
                        onChange={changeSuggestion}
                        handleRef={autocompleteRef}
                        opts={{
                            hideGoToSelectedNoteButton: true,
                            allowCreatingNotes: true
                        }}
                    />
                </OptionCardSection>

                <OptionCardSection className="include-note-size" label={t("include_note.box_size")}>
                    <div className="include-note-size-control">
                        {asImage ? (
                            <p className="include-note-as-image">{t("include_note.inserted_as_image")}</p>
                        ) : (<>
                            <SegmentedChoice<BoxSize>
                                className="include-note-size-choice"
                                options={BOX_SIZES.map((size) => ({
                                    value: size,
                                    label: t(`include_note.size_${size}`),
                                    glyph: <BoxSizeGlyph size={size} />
                                }))}
                                currentValue={boxSize}
                                onChange={setChosenBoxSize}
                            />
                            {/* All laid out in one cell, so the row has the height of the longest. */}
                            <div className="include-note-size-description">
                                {BOX_SIZES.map((size) => (
                                    <small
                                        key={size}
                                        className={clsx({ active: size === boxSize })}
                                        aria-hidden={size !== boxSize}
                                    >
                                        {t(`include_note.size_${size}_description`)}
                                    </small>
                                ))}
                            </div>
                        </>)}
                        {opts?.sizeEditable && (
                            <small className="include-note-size-hint">
                                {asImage ? t("include_note.image_size_hint") : t("include_note.size_hint")}
                            </small>
                        )}
                    </div>
                </OptionCardSection>
            </Card>
        )
    };
}

const HELP_PAGE_ID = "nBAXQFj20hS1";

/** Loads what the box size of `note` reads, and renders the form again once it has. */
function useEmbedBoxInputs(note: FNote | null | undefined) {
    const [ , setLoadedNote ] = useState<FNote | null>(null);
    useEffect(() => {
        if (!note) return;
        let isCurrent = true;
        void loadEmbedBoxInputs(note).then(() => {
            if (isCurrent) setLoadedNote(note);
        });
        return () => { isCurrent = false; };
    }, [ note ]);
}

/** The size that suits a new include of `note`, Resizable without one. */
function getSuitedBoxSize(note: FNote | null | undefined): BoxSize {
    return note ? getEmbedBoxSize(note) : "resizable";
}

/** A box of the given size on a strip of text, drawn in the text color. */
function BoxSizeGlyph({ size }: { size: BoxSize }) {
    return (
        <svg viewBox="0 0 24 18" fill="none" stroke="currentColor" stroke-width="1.5"
            stroke-linecap="round" stroke-linejoin="round">
            {BOX_SIZE_SHAPES[size]}
        </svg>
    );
}

const BOX_SIZE_SHAPES: Record<BoxSize, JSX.Element> = {
    compact: <>
        <rect x="2" y="6" width="20" height="6" rx="1.5" />
        <circle cx="5.5" cy="9" r="0.75" fill="currentColor" />
    </>,
    resizable: <>
        <rect x="2" y="1" width="20" height="16" rx="1.5" />
        <path d="M14.5 14.5 19 10M17.5 14.5 19 13" stroke-width="1" />
    </>,
    full: <>
        <path d="M2 18V2.5A1.5 1.5 0 0 1 3.5 1h17A1.5 1.5 0 0 1 22 2.5V18" />
        <path d="M6 6h12M6 10h12M6 14h8" stroke-width="1" />
    </>,
    expandable: <>
        <rect x="2" y="6" width="20" height="6" rx="1.5" />
        <path d="M5 7.75 6.75 9 5 10.25" stroke-width="1.25" />
    </>
};

/** Includes the note at `notePath` in the box size chosen by hand, otherwise the one that suits it. */
async function embedNote(
    notePath: string,
    editorApi: Pick<CKEditorApi, "addContentEmbed" | "addImage">,
    chosenBoxSize: BoxSize | null
) {
    const noteId = tree.getNoteIdFromUrl(notePath);
    if (!noteId) {
        return;
    }
    const note = await froca.getNote(noteId);

    if (note && insertsAsImage(note)) {
        editorApi.addImage(noteId);
    } else {
        if (note) await loadEmbedBoxInputs(note);
        const boxSize = chosenBoxSize ?? getSuitedBoxSize(note);
        const hideTitle = !!note && boxSize === "compact"
            && getEmbedContentInfo(note).hasCompactContent;
        editorApi.addContentEmbed(noteId, boxSize, { hideTitle });
    }
}

/** Whether a note is inserted as an image rather than included, having no use for a box. */
function insertsAsImage(note: FNote) {
    return [ "image", "canvas", "mermaid" ].includes(note.type);
}
