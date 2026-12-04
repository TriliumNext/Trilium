import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n.js";
import importService from "../../../services/import.js";
import { fileAccept } from "../../../services/utils.js";
import Button from "../../react/Button.js";
import { Card, CardSection } from "../../react/Card.js";
import FileDropZone from "../../react/FileDropZone.js";
import { useTriliumOptionBool } from "../../react/hooks/options.js";
import OptionsRow, { OptionsRowWithToggle } from "../../type_widgets/options/components/OptionsRow.js";
import type { ImportProvider, ImportProviderPanelProps } from "./types.js";

function SamsungNotesPanel({ parentNoteId, closeDialog, setFooter }: ImportProviderPanelProps) {
    const [files, setFiles] = useState<File[]>([]);
    const [compressImages] = useTriliumOptionBool("compressImages");
    const [shrinkImages, setShrinkImages] = useState(compressImages);

    // Samsung Notes exports one .sdocx file per note, so allow selecting several at once.
    const onChange = useCallback((fileList: File[] | null) => setFiles(fileList ?? []), []);

    const doImport = useCallback(async () => {
        if (!files.length) {
            return;
        }

        // Close immediately and let the shared import toasts report progress, completion and any error.
        // The upload is routed by its .sdocx extension, so no format is set; each file becomes one note.
        // uploadFiles reports upload errors in its own toast, so the rejection is swallowed.
        closeDialog();
        await importService.uploadFiles("notes", parentNoteId, files, { safeImport: "true", shrinkImages: shrinkImages ? "true" : "false" }).catch(() => {});
    }, [files, shrinkImages, parentNoteId, closeDialog]);

    // The footer effect reads `doImport` through a ref: a new footer on every change of its identity
    // would re-render the dialog, which renders this panel again.
    const doImportRef = useRef(doImport);
    doImportRef.current = doImport;

    useEffect(() => {
        setFooter(
            <Button
                text={t("samsung_notes_import.import")}
                kind="primary"
                disabled={!files.length}
                onClick={() => void doImportRef.current()}
            />
        );
    }, [files.length, setFooter]);

    return (
        <Card heading={t("samsung_notes_import.choose_file")}>
            <CardSection>
                <OptionsRow name="import-file" description={t("samsung_notes_import.description_long")} stacked>
                    <FileDropZone multiple onChange={onChange} accept={fileAccept(".sdocx")} />
                </OptionsRow>
                <OptionsRowWithToggle
                    name="shrink-images"
                    label={t("import.shrinkImages")}
                    description={t("import.shrinkImagesProviderTooltip")}
                    currentValue={compressImages && shrinkImages}
                    onChange={setShrinkImages}
                    disabled={!compressImages}
                />
            </CardSection>
        </Card>
    );
}

const provider: ImportProvider = {
    id: "samsung-notes",
    helpPage: "jQp07WiqIC8E",
    name: t("samsung_notes_import.name"),
    icon: "tn-brand tn-brand-samsung-notes",
    description: t("samsung_notes_import.description"),
    Panel: SamsungNotesPanel
};

export default provider;
