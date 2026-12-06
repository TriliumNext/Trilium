import { describe, expect, it } from "vitest";

import {
    EMAIL_CLIENT_ID_MAX_LENGTH,
    EMAIL_DEFAULT_PORTS,
    EMAIL_DEFAULT_SUBJECT_LINE,
    EMAIL_DEFAULT_TENANT,
    EMAIL_HOST_MAX_LENGTH,
    EMAIL_LINE_MAX_LENGTH,
    EMAIL_OAUTH_CALLBACK_PATH,
    EMAIL_OAUTH_PROVIDERS,
    EMAIL_OAUTH_SERVERS,
    EMAIL_SECURITIES,
    EMAIL_SIGN_IN_FAILURES
} from "./notification_channel_email.js";

describe("the settings of an email channel", () => {
    it("offer a port for every security, and only secured servers for provider tokens", () => {
        expect(Object.keys(EMAIL_DEFAULT_PORTS)).toEqual([ ...EMAIL_SECURITIES ]);
        expect(Object.keys(EMAIL_OAUTH_SERVERS)).toEqual([ ...EMAIL_OAUTH_PROVIDERS ]);
        for (const [ provider, servers ] of Object.entries(EMAIL_OAUTH_SERVERS)) {
            expect(servers.length, provider).toBeGreaterThan(0);
            for (const { host, security } of servers) {
                expect(host, provider).toMatch(/^[a-z0-9.-]+$/);
                expect(host.length, provider).toBeLessThanOrEqual(EMAIL_HOST_MAX_LENGTH);
                expect(security, provider).not.toBe("none");
            }
        }
    });

    it("keep their defaults within their own limits", () => {
        expect(EMAIL_DEFAULT_SUBJECT_LINE.length).toBeLessThanOrEqual(EMAIL_LINE_MAX_LENGTH);
        expect(EMAIL_DEFAULT_TENANT.length).toBeLessThanOrEqual(EMAIL_CLIENT_ID_MAX_LENGTH);
        expect(EMAIL_OAUTH_CALLBACK_PATH).toMatch(/^\/api\//);
        expect(new Set(EMAIL_SIGN_IN_FAILURES).size).toBe(EMAIL_SIGN_IN_FAILURES.length);
    });
});
