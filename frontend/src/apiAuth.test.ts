import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  api,
  ApiError,
  AUTH_REQUIRED_EVENT,
  hasApiAccessToken,
  setApiAccessToken,
} from "./api";

function fakeWindow() {
  const target = new EventTarget();
  const storage = new Map<string, string>();
  return Object.assign(target, {
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    },
    storage,
  });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("admin token handling", () => {
  let win: ReturnType<typeof fakeWindow>;

  beforeEach(() => {
    win = fakeWindow();
    vi.stubGlobal("window", win);
  });

  afterEach(() => {
    setApiAccessToken(null);
    vi.unstubAllGlobals();
  });

  it("keeps the token per tab and sends it with every request", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json([]));
    vi.stubGlobal("fetch", fetchMock);

    setApiAccessToken("  token-value  ");
    expect(hasApiAccessToken()).toBe(true);
    expect(win.storage.get("servicemap.adminToken")).toBe("token-value");

    await api.listServices();
    const headers = fetchMock.mock.calls[0][1].headers as Headers;
    expect(headers.get("Authorization")).toBe("Bearer token-value");
    // A GET without a body sends no JSON Content-Type (no CORS preflight).
    expect(headers.has("Content-Type")).toBe(false);
  });

  it("forgets a rejected token and asks the UI to unlock again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(json({ detail: "Editing requires the ServiceMap admin token" }, 401)),
    );
    const asked = vi.fn();
    win.addEventListener(AUTH_REQUIRED_EVENT, asked);
    setApiAccessToken("expired-token");

    const failure = await api.deleteService("svc-1").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(401);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(hasApiAccessToken()).toBe(false);
    expect(win.storage.has("servicemap.adminToken")).toBe(false);
  });

  it("verifies a candidate token without touching the stored one", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ detail: "nope" }, 401));
    vi.stubGlobal("fetch", fetchMock);
    const asked = vi.fn();
    win.addEventListener(AUTH_REQUIRED_EVENT, asked);
    setApiAccessToken("current-token");

    await expect(api.verifyWriteAccess("candidate")).rejects.toBeInstanceOf(ApiError);
    const headers = fetchMock.mock.calls[0][1].headers as Headers;
    expect(headers.get("Authorization")).toBe("Bearer candidate");
    expect(asked).not.toHaveBeenCalled();
    expect(hasApiAccessToken()).toBe(true);
  });

  it("turns FastAPI validation errors into a readable message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        json({ detail: [{ loc: ["body", "port"], msg: "Input should be less than or equal to 65535" }] }, 422),
      ),
    );
    const failure = (await api.deleteService("svc-1").catch((error: unknown) => error)) as ApiError;
    expect(failure.message).toBe("port: Input should be less than or equal to 65535");
    expect(failure.status).toBe(422);
  });
});
