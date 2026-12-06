import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";

import notificationStore from "../../../services/notifications";
import { renderInto } from "../../../test/render";
import { useNotificationActionHandler } from "./notifications";

afterEach(() => {
    notificationStore.actionHandlers.value = new Map();
});

describe("useNotificationActionHandler", () => {
    it("follows the handlers that scripts register, and gives none without a name", async () => {
        type Handler = ReturnType<typeof useNotificationActionHandler>;
        const found = new Map<string | undefined, Handler>();
        function Harness({ name }: { name: string | undefined }) {
            const handler = useNotificationActionHandler(name);
            found.set(name, handler);
            return <span>{handler ? "registered" : "missing"}</span>;
        }
        const named = renderInto(<Harness name="spec:snooze" />);
        const unnamed = renderInto(<Harness name={undefined} />);
        expect(named.textContent).toBe("missing");

        const handler = () => ({ dismiss: true as const });
        await act(async () => notificationStore.registerActionHandler("spec:snooze", handler));
        expect(named.textContent).toBe("registered");
        expect(found.get("spec:snooze")).toBe(handler);
        expect(unnamed.textContent).toBe("missing");
    });
});
