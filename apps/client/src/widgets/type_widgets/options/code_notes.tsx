import { t } from "../../../services/i18n";
import { Card, OptionCardSection } from "../../react/Card";
import { FormTextBoxWithUnit } from "../../react/FormTextBox";
import FormToggle from "../../react/FormToggle";
import { useTriliumOption, useTriliumOptionBool } from "../../react/hooks/options";
import { CODE_NOTE_OPTIONS } from "../constants";
import { CodeMimeTypesCard } from "./code_mime_types_card";
import CodeAppearanceCard from "./components/CodeAppearanceCard";
import OptionsPageHeader from "./components/OptionsPageHeader";

export default function CodeNoteSettings() {
    const [codeLineWrapEnabled, setCodeLineWrapEnabled] = useTriliumOptionBool("codeLineWrapEnabled");
    const [codeLineNumbersEnabled, setCodeLineNumbersEnabled] =
        useTriliumOptionBool("codeLineNumbersEnabled");
    const [codeNoteTabWidth] = useTriliumOption("codeNoteTabWidth");

    return (
        <>
            <OptionsPageHeader />
            <Editor
                wordWrapping={codeLineWrapEnabled} setWordWrapping={setCodeLineWrapEnabled}
                lineNumbers={codeLineNumbersEnabled} setLineNumbers={setCodeLineNumbersEnabled}
            />
            <CodeAppearanceCard
                heading={t("code_theme.title")}
                codeOptions={CODE_NOTE_OPTIONS}
                wordWrapping={codeLineWrapEnabled} lineNumbers={codeLineNumbersEnabled}
                indentSize={parseInt(codeNoteTabWidth) || 4}
            />
            <CodeMimeTypesCard heading={t("code_mime_types.title")} />
        </>
    );
}

interface EditorProps {
    wordWrapping: boolean;
    setWordWrapping: (newValue: boolean) => void;
    lineNumbers: boolean;
    setLineNumbers: (newValue: boolean) => void;
}

function Editor({ wordWrapping, setWordWrapping, lineNumbers, setLineNumbers }: EditorProps) {
    const [vimKeymapEnabled, setVimKeymapEnabled] = useTriliumOptionBool("vimKeymapEnabled");
    const [autoReadonlySize, setAutoReadonlySize] = useTriliumOption("autoReadonlySizeCode");
    const [codeNoteTabWidth, setCodeNoteTabWidth] = useTriliumOption("codeNoteTabWidth");

    return (
        <Card heading={t("code-editor-options.title")}>
            <OptionCardSection name="word-wrap" label={t("code_theme.word_wrapping")}>
                <FormToggle currentValue={wordWrapping} onChange={setWordWrapping} />
            </OptionCardSection>

            <OptionCardSection name="line-numbers" label={t("code-editor-options.line_numbers")}>
                <FormToggle currentValue={lineNumbers} onChange={setLineNumbers} />
            </OptionCardSection>

            {/* Avoid using "code" in the name of numeric inputs to prevent KeepassXC from triggering. */}
            <OptionCardSection
                name="editor-tab-width"
                label={t("code-editor-options.tab_width")}
            >
                <FormTextBoxWithUnit
                    type="number" min={1} max={16} step={1}
                    unit={t("code-editor-options.tab_width_unit")}
                    currentValue={codeNoteTabWidth}
                    onChange={setCodeNoteTabWidth}
                    onBlur={setCodeNoteTabWidth}
                />
            </OptionCardSection>

            <OptionCardSection
                name="source-readonly-threshold"
                label={t("code_auto_read_only_size.label")}
                description={t("text_auto_read_only_size.description")}
            >
                <FormTextBoxWithUnit
                    type="number" min={0}
                    unit={t("text_auto_read_only_size.unit")}
                    currentValue={autoReadonlySize}
                    onBlur={setAutoReadonlySize}
                />
            </OptionCardSection>

            <OptionCardSection
                name="vim-keymap-enabled"
                label={t("vim_key_bindings.use_vim_keybindings_in_code_notes")}
                description={t("vim_key_bindings.enable_vim_keybindings")}
            >
                <FormToggle currentValue={vimKeymapEnabled} onChange={setVimKeymapEnabled} />
            </OptionCardSection>
        </Card>
    );
}
