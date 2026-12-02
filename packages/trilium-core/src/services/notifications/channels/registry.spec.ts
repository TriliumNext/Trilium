import { beforeEach, describe, expect, it } from "vitest";

import { NotificationError } from "../model.js";
import { clearChannelTypes, getChannelType, getChannelTypes } from "./registry.js";

beforeEach(() => {
    clearChannelTypes();
});

describe("the registry of channel types", () => {
    it("lists the Node-only types as placeholders, which refuse every configuration", () => {
        expect(getChannelTypes().map((type) => [ type.type, type.isAvailable() ]))
            .toEqual([ [ "email", false ], [ "webhook", false ] ]);
        const webhook = getChannelType("webhook");
        expect(webhook?.getAddressState("specChannel")).toBeNull();
        expect(codeOf(() => webhook?.checkConfig({ template: "{}" }))).toBe("type-unavailable");
        expect(getChannelType("spechook")).toBeNull();
    });
});

function codeOf(run: () => unknown) {
    try {
        run();
        return null;
    } catch (e) {
        return e instanceof NotificationError ? e.code : `thrown: ${e}`;
    }
}
