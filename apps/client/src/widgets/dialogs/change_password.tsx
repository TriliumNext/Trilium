import { useState } from "preact/hooks";

import { t } from "../../services/i18n";
import server from "../../services/server";
import toast from "../../services/toast";
import { useTriliumEvent } from "../react/hooks/events";
import ChangePasswordModal from "../type_widgets/options/components/ChangePasswordModal";

/** Changes the password of a user who signs in with their own, unlike the primary admin. */
export default function ChangePasswordDialog() {
    const [ shown, setShown ] = useState(false);
    useTriliumEvent("showChangePasswordDialog", () => setShown(true));

    return <ChangePasswordModal show={shown} onHidden={() => setShown(false)} onChange={changeOwnPassword} />;
}

async function changeOwnPassword(currentPassword: string, newPassword: string) {
    try {
        await server.post("users/me/password", { currentPassword, newPassword });
    } catch {
        // The server's message is already shown as a toast.
        return false;
    }

    toast.showMessage(t("password.own_password_changed"));
    return true;
}
