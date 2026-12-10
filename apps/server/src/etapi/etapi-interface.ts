import type { BEtapiToken } from "@triliumnext/core";

export type ValidatorFunc = (obj: unknown) => string | undefined;

export type ValidatorMap = Record<string, ValidatorFunc[]>;

/** The flags that a route can declare, and that `getPermissions()` gives a token. */
export const ETAPI_PERMISSIONS = [ "notifications:read", "notifications:write" ] as const;
export type EtapiPermission = typeof ETAPI_PERMISSIONS[number];

/** Who makes a request: its token, or `null` where authentication is turned off. */
export interface EtapiAccess {
    token: BEtapiToken | null;
    permissions: ReadonlySet<EtapiPermission>;
}
