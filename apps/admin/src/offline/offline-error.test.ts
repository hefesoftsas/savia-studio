import { describe, expect, it } from "vitest";
import { isOfflineError } from "./offline-error";
import { RequestTimeoutError } from "../api/request-timeout";

describe("isOfflineError", () => {
  it("detects browser network failures", () => {
    expect(isOfflineError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isOfflineError(new TypeError("Load failed"))).toBe(true);
    expect(isOfflineError(new Error("Network request failed"))).toBe(true);
    expect(
      isOfflineError(new Error("NetworkError when attempting to fetch")),
    ).toBe(true);
  });

  it("detects unavailable backends and server crashes", () => {
    expect(
      isOfflineError({ code: "AUTHENTICATION_UNAVAILABLE", status: 503 }),
    ).toBe(true);
    expect(isOfflineError({ code: "HTTP_500", status: 500 })).toBe(true);
  });

  it("rejects real authorization and validation answers", () => {
    for (const status of [400, 401, 403, 404, 429]) {
      expect(
        isOfflineError({
          status,
          code: "AUTHENTICATION_UNAVAILABLE",
          message: "Failed to fetch",
        }),
      ).toBe(false);
    }
    expect(
      isOfflineError({ code: "AUTHORIZATION_FORBIDDEN", status: 403 }),
    ).toBe(false);
    expect(isOfflineError({ code: "VALIDATION_ERROR", status: 400 })).toBe(
      false,
    );
    expect(isOfflineError({ code: "LAST_ACTIVE_MEMBER", status: 409 })).toBe(
      false,
    );
    expect(isOfflineError({ code: "NOT_FOUND", status: 404 })).toBe(false);
    expect(
      isOfflineError(new Error("No fue posible eliminar el usuario.")),
    ).toBe(false);
    expect(isOfflineError(undefined)).toBe(false);
    expect(isOfflineError(null)).toBe(false);
  });

  it("treats a transport deadline as unavailable", () => {
    expect(isOfflineError(new RequestTimeoutError())).toBe(true);
    expect(isOfflineError({ status: 0, code: "REQUEST_TIMEOUT" })).toBe(true);
    expect(isOfflineError({ status: 403, code: "REQUEST_TIMEOUT" })).toBe(
      false,
    );
  });
});
