import type { TriliumNotification } from "@triliumnext/commons";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../services/notification_core_channels", () =>
    import("../../../test/fake_notification_host"));

import { fakeHost, fakePort } from "../../../test/fake_notification_host";
import { renderInto } from "../../../test/render";
import { useNotificationPort, useNotifications, useNotificationSilent } from "./notifications";

afterEach(() => {
    fakeHost.reset();
});

describe("the hooks of the panel channel", () => {
    it("draw again when a handler is registered, so that buttons follow the handlers", async () => {
        const notification: TriliumNotification = {
            notificationId: "hookHash0000000000001", id: "hook",
            raisedAt: "2026-12-07 10:00:00.000Z", updatedAt: "2026-12-07 10:00:00.000Z",
            revision: "r", category: "general",
            type: "standard", attentionLevel: "medium", state: "pending", producer: "client",
            handler: "spec:snooze", actions: [ { id: "snooze", caption: "Snooze" } ]
        };
        fakeHost.setFeed({ notifications: [ notification ] });
        function Harness() {
            const port = useNotificationPort();
            const { notifications } = useNotifications();
            const actions = notifications.flatMap((shown) => port.getActions(shown));
            return <span>{actions.map(({ caption }) => caption).join()}</span>;
        }
        const container = renderInto(<Harness />);
        expect(container.textContent).toBe("");

        await act(async () => fakeHost.registerHandler("spec:snooze"));
        expect(container.textContent).toBe("Snooze");
    });

    it("read Silent from the feed, and save it through the port", async () => {
        let setSilent = (_isSilent: boolean) => {};
        function Harness() {
            const [ isSilent, set ] = useNotificationSilent();
            setSilent = set;
            return <span>{isSilent ? "silent" : "loud"}</span>;
        }
        const container = renderInto(<Harness />);
        expect(container.textContent).toBe("loud");

        await act(async () => fakeHost.setFeed({ isSilent: true }));
        expect(container.textContent).toBe("silent");
        setSilent(false);
        expect(fakePort.setSilent).toHaveBeenCalledExactlyOnceWith(false);
    });
});
