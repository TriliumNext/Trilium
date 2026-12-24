import { useState } from "preact/hooks";

import { t } from "../../../../services/i18n";
import toast from "../../../../services/toast";
import Button from "../../../react/Button";
import FormGroup from "../../../react/FormGroup";
import FormTextBox from "../../../react/FormTextBox";
import Modal from "../../../react/Modal";

interface ChangePasswordModalProps {
    show: boolean;
    onHidden: () => void;
    /** Leaves out the current password, for one that was forgotten. `onChange` gets it empty. */
    isReset?: boolean;
    /** Changes the password and tells the user the outcome. Resolves to whether to close the dialog. */
    onChange: (currentPassword: string, newPassword: string) => Promise<boolean>;
}

/** Asks for the current password and, twice, for the new one. */
export default function ChangePasswordModal({ show, onHidden, isReset, onChange }: ChangePasswordModalProps) {
    const [oldPassword, setOldPassword] = useState("");
    const [newPassword1, setNewPassword1] = useState("");
    const [newPassword2, setNewPassword2] = useState("");

    const handleSubmit = async () => {
        if (newPassword1 !== newPassword2) {
            toast.showError(t("password.password_mismatch"));
            return;
        }

        if (await onChange(oldPassword, newPassword1)) {
            handleHidden();
        }
    };

    const handleHidden = () => {
        setOldPassword("");
        setNewPassword1("");
        setNewPassword2("");
        onHidden();
    };

    return (
        <Modal
            show={show}
            onHidden={handleHidden}
            onSubmit={handleSubmit}
            title={isReset ? t("password.reset_password") : t("password.change_password_heading")}
            className="change-password-modal"
            size="md"
            stackable
            footer={
                <>
                    <Button text={t("password.cancel")} onClick={handleHidden} />
                    <Button text={isReset ? t("password.reset_password") : t("password.change_password")} kind="primary" />
                </>
            }
        >
            {!isReset && (
                <FormGroup name="old-password" label={t("password.old_password")}>
                    <FormTextBox
                        type="password"
                        currentValue={oldPassword}
                        onChange={setOldPassword}
                    />
                </FormGroup>
            )}

            <FormGroup name="new-password1" label={t("password.new_password")}>
                <FormTextBox
                    type="password"
                    currentValue={newPassword1}
                    onChange={setNewPassword1}
                />
            </FormGroup>

            <FormGroup name="new-password2" label={t("password.new_password_confirmation")}>
                <FormTextBox
                    type="password"
                    currentValue={newPassword2}
                    onChange={setNewPassword2}
                />
            </FormGroup>
        </Modal>
    );
}
