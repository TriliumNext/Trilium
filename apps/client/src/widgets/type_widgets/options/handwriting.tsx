import "./handwriting.css";

import { useMemo } from "preact/hooks";

import { t } from "../../../services/i18n";
import ValuesInput from "../../attribute_widgets/values_input";
import Button from "../../react/Button";
import { Card, OptionCardSection } from "../../react/Card";
import { DEFAULT_COLOR_PALETTE } from "../../react/ColorPicker";
import FormToggle from "../../react/FormToggle";
import { useTriliumOption, useTriliumOptionBool, useTriliumOptionInt } from "../../react/hooks/options";
import { DEFAULT_PRESSURE_SENSITIVITY } from "../handwriting/ink_document";
import { parseInkPalette } from "../handwriting/ink_palette";
import { PressureSlider } from "../handwriting/PressureSlider";
import OptionsPageHeader from "./components/OptionsPageHeader";

/** The settings of handwriting notes that belong to the device or the user rather than to a note. */
export default function HandwritingSettings() {
    const [ savedSensitivity, setSensitivity ] = useTriliumOptionInt("handwritingPressureSensitivity");
    const sensitivity = Number.isFinite(savedSensitivity) ? savedSensitivity : DEFAULT_PRESSURE_SENSITIVITY;
    const [ hand, setHand ] = useTriliumOption("handwritingHand");
    const [ fingerDrawing, setFingerDrawing ] = useTriliumOptionBool("handwritingFingerDrawing");
    const [ twoFingerUndo, setTwoFingerUndo ] = useTriliumOptionBool("handwritingTwoFingerUndo");

    return (
        <>
            <OptionsPageHeader helpUrl="BJCquOdYNvni" />
            <Card heading={t("handwriting_settings.writing")}>
                <OptionCardSection
                    className="handwriting-pressure-sensitivity"
                    name="handwriting-pressure-sensitivity"
                    label={t("handwriting.pressure_sensitivity")}
                    description={t("handwriting_settings.pressure_sensitivity_description")}
                >
                    <PressureSlider value={sensitivity} onChange={setSensitivity} />
                </OptionCardSection>
                <OptionCardSection
                    name="handwriting-left-handed"
                    label={t("handwriting.left_handed")}
                    description={t("handwriting_settings.left_handed_description")}
                >
                    <FormToggle
                        currentValue={hand === "left"}
                        onChange={(isLeft) => setHand(isLeft ? "left" : "right")}
                    />
                </OptionCardSection>
                <OptionCardSection
                    name="handwriting-finger-drawing"
                    label={t("handwriting.finger_drawing")}
                    description={t("handwriting_settings.finger_drawing_description")}
                >
                    <FormToggle currentValue={fingerDrawing} onChange={setFingerDrawing} />
                </OptionCardSection>
                <OptionCardSection
                    name="handwriting-two-finger-undo"
                    label={t("handwriting.two_finger_undo")}
                    description={t("handwriting_settings.two_finger_undo_description")}
                >
                    <FormToggle currentValue={twoFingerUndo} onChange={setTwoFingerUndo} />
                </OptionCardSection>
            </Card>
            <PaletteCard />
        </>
    );
}

/** The colors that the pen and the highlighter offer, shared by both. */
function PaletteCard() {
    const [ saved, setSaved ] = useTriliumOption("handwritingColors");
    const palette = useMemo(() => parseInkPalette(saved), [ saved ]);

    return (
        <Card
            className="handwriting-palette"
            heading={t("handwriting_settings.colors")}
            description={t("handwriting_settings.colors_description")}
            actions={
                <Button
                    className="handwriting-palette-reset"
                    kind="lowProfile"
                    size="small"
                    text={t("handwriting_settings.reset_colors")}
                    disabled={palette === DEFAULT_COLOR_PALETTE}
                    onClick={() => setSaved("")}
                />
            }
        >
            <ValuesInput
                labelType="color"
                values={palette}
                onCommit={(colors) => setSaved(JSON.stringify(colors))}
                addButtonText={t("handwriting_settings.add_color")}
                removeButtonText={t("handwriting_settings.remove_color")}
            />
        </Card>
    );
}
