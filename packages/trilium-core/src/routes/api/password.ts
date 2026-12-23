import type { ChangePasswordResponse } from "@triliumnext/commons";
import { t } from "i18next";

import { ValidationError } from "../../errors.js";
import type { Request } from "../../http_interface";
import passwordService from "../../services/encryption/password.js";
import { getLog } from "../../services/log.js";

/** Answers a wrong password with 400, since the login rate limiter counts no status below that. */
async function changePassword(req: Request): Promise<ChangePasswordResponse> {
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

function resetPassword(req: Request) {
    // protection against accidental call (not a security measure)
    if (req.query.really !== "yesIReallyWantToResetPasswordAndLoseAccessToMyProtectedNotes") {
        throw new ValidationError("Incorrect password reset confirmation");
    }

    return passwordService.resetPassword();
}

export default {
    changePassword,
    resetPassword
};
