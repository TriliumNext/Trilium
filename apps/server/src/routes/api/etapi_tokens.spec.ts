import type { EtapiToken } from "@triliumnext/commons";
import { cls, user_service as userService } from "@triliumnext/core";
import type { Request } from "express";
import { describe, expect, it, vi } from "vitest";

import etapiTokenService from "../../services/etapi_tokens.js";
import etapiTokensRoute from "./etapi_tokens.js";

function req(body: Record<string, unknown> = {}, params: Record<string, string> = {}) {
    return { body, params } as unknown as Request<{ etapiTokenId: string }>;
}

describe("ETAPI tokens API", () => {
    it("creates, lists, renames and deletes a token", () => {
        const created = cls.initAsSystem(() => etapiTokensRoute.createToken(req({ tokenName: "spec-token" })));
        expect(created.authToken).toBeTruthy();

        const token = cls.initAsSystem(() => etapiTokensRoute.getTokens().find(t => t.name === "spec-token"));
        const etapiTokenId = token?.etapiTokenId ?? "";
        expect(etapiTokenId).toBeTruthy();

        cls.initAsSystem(() => etapiTokensRoute.patchToken(req({ name: "renamed" }, { etapiTokenId })));
        const renamed = cls.initAsSystem(() => etapiTokensRoute.getTokens().find(t => t.etapiTokenId === etapiTokenId));
        expect(renamed?.name).toBe("renamed");

        cls.initAsSystem(() => etapiTokensRoute.deleteToken(req({}, { etapiTokenId })));
        const afterDelete = cls.initAsSystem(() => etapiTokensRoute.getTokens().find(t => t.etapiTokenId === etapiTokenId));
        expect(afterDelete).toBeUndefined();
    });

    it("lets each user manage their own tokens, and the primary admin those whose user is gone", () => {
        const memberId = cls.initAsSystem(() => userService.createUser("token-member", null, false));
        const adminId = cls.initAsSystem(() => userService.createUser("token-admin", null, true));
        const names = () => etapiTokensRoute.getTokens().map(t => t.name);
        const create = (tokenName: string) => {
            const { authToken } = etapiTokensRoute.createToken(req({ tokenName }));
            return authToken.split("_")[0];
        };
        try {
            const memberTokenId = cls.initAsUser(memberId, () => create("member-token"));
            const adminTokenId = cls.initAsUser(adminId, () => create("admin-token"));
            expect(cls.initAsUser(memberId, names)).toEqual([ "member-token" ]);
            expect(cls.initAsUser(adminId, names)).toEqual([ "admin-token" ]);

            for (const [ userId, etapiTokenId ] of [ [ memberId, adminTokenId ], [ adminId, memberTokenId ] ]) {
                expect(() => cls.initAsUser(userId, () => etapiTokensRoute.patchToken(req({ name: "taken" }, { etapiTokenId }))))
                    .toThrow(/does not exist/);
                cls.initAsUser(userId, () => etapiTokensRoute.deleteToken(req({}, { etapiTokenId })));
            }
            expect(cls.initAsUser(memberId, names)).toEqual([ "member-token" ]);
            expect(cls.initAsUser(adminId, names)).toEqual([ "admin-token" ]);

            expect(cls.initAsSystem(names)).not.toContain("member-token");
            cls.initAsSystem(() => userService.deleteUser(memberId));
            expect(cls.initAsSystem(names)).toContain("member-token");
            expect(cls.initAsUser(adminId, names)).not.toContain("member-token");
            cls.initAsSystem(() => etapiTokensRoute.deleteToken(req({}, { etapiTokenId: memberTokenId })));
            expect(cls.initAsSystem(names)).not.toContain("member-token");
        } finally {
            cls.initAsSystem(() => {
                userService.deleteUser(memberId);
                userService.deleteUser(adminId);
            });
        }
    });

    it("returns tokens sorted by creation date", () => {
        const token = (name: string, utcDateCreated: string) => ({ etapiTokenId: name, name, utcDateCreated }) as EtapiToken;
        vi.spyOn(etapiTokenService, "getTokens").mockReturnValue([
            token("middle", "2024-02-01 00:00:00.000Z"),
            token("newest", "2024-03-01 00:00:00.000Z"),
            token("oldest", "2024-01-01 00:00:00.000Z")
        ] as ReturnType<typeof etapiTokenService.getTokens>);

        try {
            expect(cls.initAsSystem(() => etapiTokensRoute.getTokens()).map(t => t.name)).toEqual([ "oldest", "middle", "newest" ]);
        } finally {
            vi.restoreAllMocks();
        }
    });
});
