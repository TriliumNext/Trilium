import { t } from "../../../services/i18n";
import { Card, OptionCardSection } from "../../react/Card";
import FormToggle from "../../react/FormToggle";
import { useTriliumOption, useTriliumOptionBool } from "../../react/hooks/options";
import { parseDrawingLayout, parseDrawingPaper } from "../handwriting/drawing_defaults";
import { LayoutPicker, PaperPicker } from "../handwriting/PaperPicker";
import OptionsPageHeader from "./components/OptionsPageHeader";
import RelatedSettings from "./components/RelatedSettings";

/** The settings of the `/` commands of text notes, with a page under it for each command that has its own. */
export default function SlashCommandSettings() {
    const [ enabled, setEnabled ] = useTriliumOptionBool("textNoteSlashCommandsEnabled");

    return (
        <>
            <OptionsPageHeader />
            <Card>
                <OptionCardSection
                    name="slash-commands-enabled"
                    label={t("editorfeatures.slash_commands_enabled")}
                    description={t("editorfeatures.slash_commands_description")}
                >
                    <FormToggle currentValue={enabled} onChange={setEnabled} />
                </OptionCardSection>
            </Card>
            <RelatedSettings
                title={t("slash_command_settings.commands")}
                items={[ {
                    title: "/handwriting",
                    description: t("slash_command_settings.handwriting_description"),
                    targetPage: "_optionsSlashHandwriting"
                } ]}
            />
        </>
    );
}

/** What a drawing inserted by `/handwriting` starts with. */
export function SlashHandwritingSettings() {
    const [ savedLayout, setLayout ] = useTriliumOption("handwritingDrawingLayout");
    const [ savedPaper, setPaper ] = useTriliumOption("handwritingDrawingPaper");
    const [ alwaysLight, setAlwaysLight ] = useTriliumOptionBool("handwritingDrawingAlwaysLight");
    const layout = parseDrawingLayout(savedLayout);
    const paper = parseDrawingPaper(savedPaper);

    return (
        <>
            <OptionsPageHeader />
            <Card
                heading={t("slash_command_settings.new_drawings")}
                description={t("slash_command_settings.new_drawings_description")}
            >
                <OptionCardSection label={t("handwriting.layout")} stacked>
                    <LayoutPicker layout={layout} paper={paper} lightPaper={alwaysLight} onChange={setLayout} />
                </OptionCardSection>
                <OptionCardSection label={t("handwriting.paper")} stacked>
                    <PaperPicker paper={paper} lightPaper={alwaysLight} onChange={setPaper} />
                </OptionCardSection>
                <OptionCardSection
                    name="handwriting-drawing-always-light"
                    label={t("always_light_switch.title")}
                    description={t("slash_command_settings.always_light_description")}
                >
                    <FormToggle currentValue={alwaysLight} onChange={setAlwaysLight} />
                </OptionCardSection>
            </Card>
            <RelatedSettings items={[ {
                title: t("handwriting.settings"),
                description: t("slash_command_settings.handwriting_settings_description"),
                targetPage: "_optionsHandwriting"
            } ]} />
        </>
    );
}
