import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import server from "../../services/server";
import toast from "../../services/toast";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import ChangePasswordDialog from "./change_password";

vi.mock("../../services/i18n", () => ({
    t: (key: string) => key
}));

describe("ChangePasswordDialog", () => {
    let container: HTMLElement;
    let post: ReturnType<typeof vi.spyOn>;
    let showMessage: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
        const host = new Component();
        post = vi.spyOn(server, "post").mockResolvedValue(undefined);
        showMessage = vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        container = renderInto(
            <ParentComponent.Provider value={host}>
                <ChangePasswordDialog />
            </ParentComponent.Provider>
        );
        await act(async () => { void host.handleEventInChildren("showChangePasswordDialog", {}); });
    });

    afterEach(() => { vi.restoreAllMocks(); });

    const isShown = () => !!container.querySelector(".change-password-modal .modal-dialog");

    async function submit(...values: [ string, string, string ]) {
        const boxes = container.querySelectorAll<HTMLInputElement>(".change-password-modal input[type='password']");
        expect(boxes).toHaveLength(3);
        for (const [ index, box ] of boxes.entries()) {
            await act(async () => {
                box.value = values[index];
                box.dispatchEvent(new Event("input", { bubbles: true }));
            });
        }
        await act(async () => { container.querySelector<HTMLFormElement>(".change-password-modal form")?.requestSubmit(); });
    }

    it("changes the password of the signed-in user, and stays open when the server refuses", async () => {
        expect(isShown()).toBe(true);
        post.mockRejectedValueOnce({ status: 400 });
        await submit("wrong", "new1234", "new1234");
        expect(post).toHaveBeenCalledWith("users/me/password", { currentPassword: "wrong", newPassword: "new1234" });
        expect(showMessage).not.toHaveBeenCalled();
        expect(isShown()).toBe(true);

        await submit("right", "new1234", "new1234");
        expect(post).toHaveBeenLastCalledWith("users/me/password", { currentPassword: "right", newPassword: "new1234" });
        expect(showMessage).toHaveBeenCalledWith("password.own_password_changed");
        await vi.waitFor(() => expect(isShown()).toBe(false));
    });
});
