import type { ChangePasswordResponse } from "@triliumnext/commons";
import { t } from "i18next";

import { ValidationError } from "../../errors.js";
import type { Request } from "../../http_interface";
import passwordService from "../../services/encryption/password.js";
import { getLog } from "../../services/log.js";
import userService from "../../services/user_service.js";

const MIN_PASSWORD_LENGTH = 4;

/** Answers a wrong password with 400, since the login rate limiter counts no status below that. */
async function changePassword(req: Request): Promise<ChangePasswordResponse> {
    userService.ensurePrimaryAdminAccess();

    if (passwordService.isPasswordSet()) {
        const result = await passwordService.changePassword(req.body.current_password, req.body.new_password);
        if (!result.success && !result.code) {
            getLog().warn("Wrong current password while changing the instance password.");
            throw new ValidationError(t("password.incorrect"));
        }
        return result;
    }
    return await passwordService.setPassword(req.body.new_password);
}

/**
 * Removes the password, for the next visitor of the set-password page to choose one. Where others can
 * sign in, the request must bring the new password instead, so that none of them gets there first.
 */
async function resetPassword(req: Request): Promise<ChangePasswordResponse> {
    userService.ensurePrimaryAdminAccess();

    // protection against accidental call (not a security measure)
    if (req.query.really !== "yesIReallyWantToResetPasswordAndLoseAccessToMyProtectedNotes") {
        throw new ValidationError("Incorrect password reset confirmation");
    }

    if (!userService.hasUsersWithOwnPassword()) {
        return passwordService.resetPassword();
    }

    const newPassword = req.body?.new_password;
    if (newPassword === undefined) {
        return { success: false, code: "new-password-required", message: "Others can sign in, so a reset needs the new password." };
    }
    if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD_LENGTH) {
        throw new ValidationError(t("password.too-short", { length: MIN_PASSWORD_LENGTH }));
    }
    return await passwordService.replaceLostPassword(newPassword);
}

export default {
    changePassword,
    resetPassword
};
