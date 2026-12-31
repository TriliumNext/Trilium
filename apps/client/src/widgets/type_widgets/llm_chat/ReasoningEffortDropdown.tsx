import type { LlmModelInfo, LlmReasoningEffort } from "@triliumnext/commons";

import { t } from "../../../services/i18n.js";
import { getComposerToggleProps } from "../../react/Composer.js";
import Dropdown from "../../react/Dropdown.js";
import { FormListItem } from "../../react/FormList.js";

/**
 * The reasoning effort picker of the chat input bar, for a model that lists
 * `reasoningEfforts`; such a model has no extended thinking switch. It stands
 * beside the model picker and shares its combobox styling.
 */
export default function ReasoningEffortDropdown({ model, value, onChange, disabled }: {
    model: LlmModelInfo;
    /** The chat's chosen level; undefined means the model's default. */
    value: LlmReasoningEffort | undefined;
    onChange: (effort: LlmReasoningEffort) => void;
    disabled?: boolean;
}) {
    const effective = effectiveReasoningEffort(model, value);
    const label = t(`llm_chat.reasoning_effort_levels.${effective}`);

    return (
        <Dropdown
            {...getComposerToggleProps({
                icon: "bx bx-brain",
                label,
                title: t("llm_chat.reasoning_effort_title", { level: label })
            })}
            disabled={disabled}
            mobileBottomSheet
        >
            {(model.reasoningEfforts ?? []).map(level => (
                <FormListItem key={level} checked={level === effective} onClick={() => onChange(level)}>
                    {t(`llm_chat.reasoning_effort_levels.${level}`)}
                </FormListItem>
            ))}
        </Dropdown>
    );
}

/** The level a turn runs at: the chat's choice where the model has it, else the model's default, else its strongest. */
export function effectiveReasoningEffort(model: LlmModelInfo, value: LlmReasoningEffort | undefined): LlmReasoningEffort {
    const levels = model.reasoningEfforts ?? [];
    if (value && levels.includes(value)) {
        return value;
    }
    return model.defaultReasoningEffort ?? levels[levels.length - 1] ?? "high";
}
