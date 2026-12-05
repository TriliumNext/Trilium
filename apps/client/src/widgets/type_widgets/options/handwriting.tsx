import "./handwriting.css";

import { t } from "../../../services/i18n";
import { Card, OptionCardSection } from "../../react/Card";
import FormToggle from "../../react/FormToggle";
import { useTriliumOption, useTriliumOptionBool, useTriliumOptionInt } from "../../react/hooks/options";
import { DEFAULT_PRESSURE_SENSITIVITY } from "../handwriting/ink_document";
import { PressureSlider } from "../handwriting/PressureSlider";
import OptionsPageHeader from "./components/OptionsPageHeader";

/** The settings of handwriting notes that belong to the device or the user rather than to a note. */
export default function HandwritingSettings() {
    const [ savedSensitivity, setSensitivity ] = useTriliumOptionInt("handwritingPressureSensitivity");
    const sensitivity = Number.isFinite(savedSensitivity) ? savedSensitivity : DEFAULT_PRESSURE_SENSITIVITY;
    const [ hand, setHand ] = useTriliumOption("handwritingHand");
    const [ fingerDrawing, setFingerDrawing ] = useTriliumOptionBool("handwritingFingerDrawing");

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
            </Card>
        </>
    );
}
