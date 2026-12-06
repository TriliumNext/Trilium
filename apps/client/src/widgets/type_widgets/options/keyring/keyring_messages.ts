/**
 * @module
 *
 * The sentences of the keyring's cards for the codes of the keyring routes, and the description
 * of a secret's destination.
 */
import type { KeyringRouteErrorCode, ScriptSecretView } from "@triliumnext/commons";

import { t } from "../../../../services/i18n";
import { getKeyringErrorCode } from "../../../../services/keyring";

/** The refusals that the cards explain. Any other is shown as a failed request. */
const EXPLAINED_REFUSALS: KeyringRouteErrorCode[] = [
    "locked", "unavailable", "stale", "busy", "expired", "wrong-code", "stopped",
    "protected-bundle", "refused", "not-runnable", "not-allowed", "too-large", "invalid-input",
    "not-found"
];

/** The sentence for a failed request of the cards. */
export function getKeyringMessage(error: unknown) {
    const code = getKeyringErrorCode(error);
    return EXPLAINED_REFUSALS.includes(code)
        ? t(`keyring.refusals.${code}`)
        : t("keyring.refusals.failed");
}

/** What the card says of a secret beside its name: where it goes, and whether a label names it. */
export function describeSecret({ binding, isDeclared }: ScriptSecretView) {
    const sentences: string[] = [];
    if (binding) {
        const destination = `${binding.origin}${binding.pathPrefix ?? ""}`;
        sentences.push("header" in binding.placement
            ? t("keyring.binding_header", { destination, name: binding.placement.header })
            : t("keyring.binding_query", { destination, name: binding.placement.query }));
    }
    if (!isDeclared) {
        sentences.push(t("keyring.secret_undeclared"));
    }
    return sentences.join(" ");
}
