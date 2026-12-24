import { BEtapiToken, cls, ForbiddenError, user_service } from "@triliumnext/core";
import { beforeAll, describe, expect, it, vi } from "vitest";

import etapiTokens from "./etapi_tokens.js";
import sql_init from "./sql_init.js";
import { toBase64 } from "./utils.js";

describe("etapi_tokens", () => {
    beforeAll(async () => {
        sql_init.initializeDb();
        await sql_init.dbReady;
    });

    describe("parseAuthToken", () => {
        it("returns null for missing auth", () => {
            expect(etapiTokens.parseAuthToken(undefined)).toBeNull();
            expect(etapiTokens.parseAuthToken("")).toBeNull();
        });

        it("parses the legacy single-chunk format and the id_token format", () => {
            expect(etapiTokens.parseAuthToken("legacytoken")).toEqual({ token: "legacytoken" });
            expect(etapiTokens.parseAuthToken("abc123_secrettoken")).toEqual({
                etapiTokenId: "abc123",
                token: "secrettoken"
            });
        });

        it("returns null for a malformed three-chunk token", () => {
            expect(etapiTokens.parseAuthToken("a_b_c")).toBeNull();
        });

        it("strips a Bearer prefix", () => {
            expect(etapiTokens.parseAuthToken("Bearer id_tok")).toEqual({
                etapiTokenId: "id",
                token: "tok"
            });
        });

        it("parses Basic auth with the 'etapi' username", () => {
            const basic = "Basic " + toBase64("etapi:id_tok");
            expect(etapiTokens.parseAuthToken(basic)).toEqual({ etapiTokenId: "id", token: "tok" });
        });

        it("rejects Basic auth with the wrong username or wrong chunk count", () => {
            expect(etapiTokens.parseAuthToken("Basic " + toBase64("wrong:tok"))).toBeNull();
            expect(etapiTokens.parseAuthToken("Basic " + toBase64("nocolon"))).toBeNull();
            expect(etapiTokens.parseAuthToken("Basic " + toBase64("a:b:c"))).toBeNull();
        });
    });

    describe("createToken + isValidAuthHeader", () => {
        it("creates a token that validates via its id_token, Bearer and Basic forms", () => {
            const { authToken } = cls.init(() => etapiTokens.createToken("My token"));
            expect(authToken).toContain("_");

            expect(etapiTokens.isValidAuthHeader(authToken)).toBe(true);
            expect(etapiTokens.isValidAuthHeader(`Bearer ${authToken}`)).toBe(true);
            expect(etapiTokens.isValidAuthHeader("Basic " + toBase64(`etapi:${authToken}`))).toBe(true);

            // legacy form (no id) should also match by scanning all tokens
            const legacyToken = authToken.split("_")[1];
            expect(etapiTokens.isValidAuthHeader(legacyToken)).toBe(true);
        });

        it("rejects unparseable, unknown-id, and non-matching tokens", () => {
            expect(etapiTokens.isValidAuthHeader(undefined)).toBe(false);
            expect(etapiTokens.isValidAuthHeader("a_b_c")).toBe(false);
            expect(etapiTokens.isValidAuthHeader("nonexistentid_sometoken")).toBe(false);
            expect(etapiTokens.isValidAuthHeader("unmatchedlegacytoken")).toBe(false);
        });
    });

    describe("getTokenByAuthHeader + getPermissions", () => {
        it("finds the token of each form of the header and of the old form of a token", () => {
            const { authToken } = cls.init(() => etapiTokens.createToken("Finder"));
            const [ etapiTokenId, secret ] = authToken.split("_");
            for (const header of [ authToken, `Bearer ${authToken}`,
                `Basic ${toBase64(`etapi:${authToken}`)}`, secret ]) {
                expect(etapiTokens.getTokenByAuthHeader(header)?.etapiTokenId, header)
                    .toBe(etapiTokenId);
            }

            for (const header of [ undefined, "a_b_c", `${etapiTokenId}_wrongsecret`,
                "nonexistentid_sometoken", "unmatchedlegacytoken",
                `Basic ${toBase64(`other:${authToken}`)}` ]) {
                expect(etapiTokens.getTokenByAuthHeader(header), header).toBeNull();
            }

            cls.init(() => etapiTokens.deleteToken(etapiTokenId));
            expect(etapiTokens.getTokenByAuthHeader(authToken)).toBeNull();
            expect(etapiTokens.getTokenByAuthHeader(secret)).toBeNull();
        });

        it("gives every token, and a request without one, both flags of notifications", () => {
            const { authToken } = cls.init(() => etapiTokens.createToken("Flags"));
            const token = etapiTokens.getTokenByAuthHeader(authToken);
            expect(token).not.toBeNull();
            for (const holder of [ token, null ]) {
                expect([ ...etapiTokens.getPermissions(holder) ].sort())
                    .toEqual([ "notifications:read", "notifications:write" ]);
            }
        });
    });

    describe("getOwner + runAsOwner", () => {
        const tokenOf = (userId?: string) => new BEtapiToken({ name: "Owned", tokenHash: "h", userId });
        const readScope = () => ({ isSystem: cls.isSystem(), userId: cls.getUserId() });

        it("acts for the instance when a single user does not know the token's user", () => {
            for (const token of [ tokenOf(), tokenOf("user-of-another-instance") ]) {
                expect(etapiTokens.getOwner(token)).toEqual({});
                expect(etapiTokens.runAsOwner(token, readScope)).toEqual({ isSystem: true, userId: undefined });
            }
        });

        it("acts for the token's user, and refuses the token once they are deleted", () => {
            const userId = cls.initAsSystem(() => user_service.createUser("etapi-owner-spec", null, false));
            const token = tokenOf(userId);
            try {
                expect(etapiTokens.runAsOwner(token, readScope)).toEqual({ isSystem: false, userId });
                // With several users, nobody can tell whose this token is.
                expect(etapiTokens.getOwner(tokenOf())).toBeNull();
            } finally {
                cls.initAsSystem(() => user_service.deleteUser(userId));
            }

            const callback = vi.fn();
            expect(etapiTokens.getOwner(token)).toBeNull();
            expect(() => etapiTokens.runAsOwner(token, callback)).toThrow(ForbiddenError);
            expect(callback).not.toHaveBeenCalled();
        });
    });

    describe("deleteTokensOfUser", () => {
        it("deletes every token of the user, whoever asks, and no other", () => {
            const userId = cls.initAsSystem(() => user_service.createUser("etapi-delete-spec", null, false));
            const create = () => etapiTokens.createToken("Owned").authToken;
            const own = [ cls.initAsUser(userId, create), cls.initAsUser(userId, create) ];
            const other = cls.initAsSystem(create);
            const areValid = () => [ ...own, other ].map((token) => etapiTokens.isValidAuthHeader(token));
            expect(areValid()).toEqual([ true, true, true ]);

            // Completing a setup link has no user in its scope.
            cls.init(() => etapiTokens.deleteTokensOfUser(userId));

            expect(areValid()).toEqual([ false, false, true ]);
            cls.initAsSystem(() => user_service.deleteUser(userId));
        });
    });

    describe("rename / delete / get", () => {
        it("renames an existing token and lists it", () => {
            const { authToken } = cls.init(() => etapiTokens.createToken("Before"));
            const etapiTokenId = authToken.split("_")[0];

            cls.init(() => etapiTokens.renameToken(etapiTokenId, "After"));

            const tokens = etapiTokens.getTokens();
            const renamed = tokens.find((t) => t.etapiTokenId === etapiTokenId);
            expect(renamed?.name).toBe("After");
        });

        it("throws when renaming a non-existent token", () => {
            cls.init(() => {
                expect(() => etapiTokens.renameToken("doesNotExist", "x")).toThrow();
            });
        });

        it("deletes a token and treats a repeat delete as a no-op", () => {
            const { authToken } = cls.init(() => etapiTokens.createToken("ToDelete"));
            const etapiTokenId = authToken.split("_")[0];

            cls.init(() => etapiTokens.deleteToken(etapiTokenId));
            expect(etapiTokens.getTokens().some((t) => t.etapiTokenId === etapiTokenId)).toBe(false);

            // deleting again is a no-op (already deleted)
            cls.init(() => expect(() => etapiTokens.deleteToken(etapiTokenId)).not.toThrow());
        });
    });
});
