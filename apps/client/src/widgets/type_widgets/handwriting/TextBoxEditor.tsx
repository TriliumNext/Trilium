import {
    AttributeEditor, type CKTextEditor, type EditorConfig, TEXT_BOX_BLOCK_TOOLBAR, TEXT_BOX_PLUGINS, TEXT_BOX_TOOLBAR
} from "@triliumnext/ckeditor5";
import type { DISPLAYABLE_LOCALE_IDS } from "@triliumnext/commons";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import link from "../../../services/link";
import CKEditor, { type CKEditorApi } from "../../react/CKEditor";
import { useTriliumOption } from "../../react/hooks/options";
import { buildMathConfig, buildSlashCommandConfig } from "../text/config";

/** The box an editor edits: its key, which changes for another box, and the content it starts with. */
export interface EditedTextBox {
    key: string;
    html: string;
}

interface TextBoxEditorProps {
    /** The box to edit, or `undefined` while none is. A later `html` of the same box does not replace what is typed. */
    edited: EditedTextBox | undefined;
    /** Called once the editor can show a box, so it can replace the rendered text. */
    onReady(): void;
    /** Called with the content of `edited` after each change made in the editor. */
    onChange(html: string): void;
}

/**
 * The text editor of the text boxes: an `AttributeEditor` with `TEXT_BOX_PLUGINS`, which keep the
 * formatting of an imported page, a toolbar over the selection that formats it, and a block
 * toolbar and the slash commands that insert content. `TextBoxLayer` keeps one editor and moves it
 * to the box being edited, which this component loads and focuses without creating a new editor.
 */
export default function TextBoxEditor({ edited, onReady, onChange }: TextBoxEditorProps) {
    const apiRef = useRef<CKEditorApi | undefined>(undefined);
    const editorRef = useRef<CKTextEditor | undefined>(undefined);
    const [ isReady, setReady ] = useState(false);
    const configRef = useRef<EditorConfig>(buildConfig());
    const [ uiLanguage ] = useTriliumOption("locale");
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    /**
     * Whether the content of another box is being loaded, which is no change of the box. Until
     * the editor is ready, `CKEditor` sets the empty content it starts with, which is none either.
     */
    const isLoadingRef = useRef(true);
    const editedRef = useRef(edited);
    editedRef.current = edited;

    // Right after the render that shows the editor over the box, so that it takes the focus in the
    // same task as the press that opened the box.
    useLayoutEffect(() => {
        const editor = editorRef.current;
        const box = editedRef.current;
        if (!isReady || !editor) return;
        if (!box) {
            // A hidden editor that keeps the focus would keep the keyboard and Scribble on an iPad.
            const editable = editor.ui.getEditableElement();
            if (editable?.contains(document.activeElement) && document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
            }
            return;
        }
        isLoadingRef.current = true;
        editor.setData(box.html);
        isLoadingRef.current = false;
        // The undo steps of the previous box do not apply to this one.
        for (const name of [ "undo", "redo" ]) {
            const command = editor.commands.get(name) as { clearStack?(): void } | undefined;
            command?.clearStack?.();
        }
        apiRef.current?.focus();
    }, [ isReady, edited?.key ]);

    return (
        <CKEditor
            apiRef={apiRef}
            className="handwriting-text-editor"
            editor={AttributeEditor}
            config={configRef.current}
            uiLanguage={uiLanguage as DISPLAYABLE_LOCALE_IDS}
            onChange={(changed) => {
                if (!isLoadingRef.current && editedRef.current) onChangeRef.current(changed ?? "");
            }}
            onInitialized={(editor) => {
                editorRef.current = editor;
                isLoadingRef.current = false;
                setReady(true);
                onReady();
            }}
        />
    );
}

/** The configuration of the editor; the slash commands follow the option of text notes. */
export function buildConfig(): EditorConfig {
    return {
        extraPlugins: TEXT_BOX_PLUGINS,
        toolbar: { items: TEXT_BOX_TOOLBAR },
        blockToolbar: TEXT_BOX_BLOCK_TOOLBAR,
        slashCommand: buildSlashCommandConfig(),
        table: { contentToolbar: [ "tableColumn", "tableRow", "mergeTableCells" ] },
        math: buildMathConfig(),
        referenceLink: {
            getTitle: link.getReferenceLinkTitle,
            getTitleSync: link.getReferenceLinkTitleSync
        },
        licenseKey: "GPL"
    };
}
