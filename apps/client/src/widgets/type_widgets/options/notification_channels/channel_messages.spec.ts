import { describe, expect, it, vi } from "vitest";

vi.mock("../../../../services/i18n", () => ({
    t: (key: string) => key
}));

import { NotificationRequestError } from "../../../../services/notifications";
import { formatAttributeChange, getRefusalCode, getRefusalMessage } from "./channel_messages";

describe("formatAttributeChange", () => {
    it("writes a change as the attribute editor does, with bidirectional controls marked", () => {
        expect(formatAttributeChange({
            change: "added", type: "relation", name: "template", value: "t1"
        })).toBe("~template=\"t1\"");
        expect(formatAttributeChange({
            change: "removed", type: "label", name: "topic", previousValue: "alerts"
        })).toBe("#topic=\"alerts\"");
        expect(formatAttributeChange({ change: "added", type: "label", name: "run", value: "" }))
            .toBe("#run");
        expect(formatAttributeChange({
            change: "changed", type: "label", name: "topic", value: "alerts"
        })).toBe("#topic=\"\" → \"alerts\"");
        expect(formatAttributeChange({
            change: "changed", type: "label", name: "topic", previousValue: "alerts"
        })).toBe("#topic=\"alerts\" → \"\"");
        expect(formatAttributeChange({
            change: "added", type: "label", name: "topic", value: "\u{202E}alerts"
        })).toBe("#topic=\"[U+202E]alerts\"");
    });
});

describe("getRefusalCode", () => {
    it("reads the code of a refusal, and takes any other failure as internal", () => {
        const refusal = new NotificationRequestError("rate-limit");
        expect(getRefusalCode(refusal)).toBe("rate-limit");
        expect(getRefusalMessage(refusal)).toBe("notification_channels.refusals.rate-limit");

        const failure = new TypeError("Failed to fetch");
        expect(getRefusalCode(failure)).toBe("internal");
        expect(getRefusalMessage(failure)).toBe("notification_channels.refusals.internal");
    });
});
