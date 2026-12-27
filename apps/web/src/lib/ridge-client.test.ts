import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRidge } from "@useridge/js";

import { useAccountStore } from "@/stores/account";
import { loadAccount } from "@/lib/sync/session";
import { identifyVisit } from "./ridge-client";

const identify = vi.hoisted(() => vi.fn());
vi.mock("@useridge/js", () => ({ createRidge: vi.fn(() => ({ identify })) }));
vi.mock("@/lib/sync/engine", () => ({ syncLibrary: vi.fn() }));
vi.mock("@/lib/sync/device", () => ({
  readDeviceLibrary: vi.fn(),
  writeDeviceLibrary: vi.fn(),
  readSyncRecord: () => null,
  writeSyncRecord: vi.fn(),
  hasUnsyncedChanges: () => false,
}));

const visitor = { id: "student", email: "student@example.org", pictures: [] };
const proof = { proof: "mock-proof-for-tests", eventId: "event-1" };
const publishableKey = ["pk", "live", "mock"].join("_");
const post = vi.fn();
let signedIn: boolean;
let enabled: boolean;

beforeEach(() => {
  signedIn = false;
  enabled = true;
  vi.stubEnv("VITE_PUBLIC_RIDGE_PUBLISHABLE_KEY", publishableKey);
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/account") {
      return Response.json({ user: signedIn ? visitor : null, methods: {}, ridgeEnabled: enabled });
    }
    post(url, init);
    return new Response(null, { status: 204 });
  });
  identify.mockResolvedValue({ ...proof, browserId: "untrusted", confidence: 0.99 });
});
afterEach(() => {
  useAccountStore.setState(useAccountStore.getInitialState(), true);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  identify.mockReset();
});

it("identifies guests once without a POST, then uses a fresh scan after sign-in", async () => {
  identify.mockResolvedValueOnce({ proof: "guest", eventId: "guest-event" });
  await loadAccount();
  await loadAccount();
  await vi.waitFor(() => expect(identify).toHaveBeenCalledOnce());
  expect(post).not.toHaveBeenCalled();
  signedIn = true;
  await loadAccount();
  await loadAccount();
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(identify).toHaveBeenCalledTimes(2);
  expect(createRidge).toHaveBeenCalledWith({
    publishableKey,
    endpoint: "https://edge.useridge.dev",
  });
  expect(post).toHaveBeenCalledWith("/api/link-browser", {
    method: "POST",
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(proof),
  });
});

it("identifies a returning authenticated visitor only once", async () => {
  signedIn = true;
  await Promise.all([loadAccount(), loadAccount()]);
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(identify).toHaveBeenCalledOnce();
});

it("skips disabled deployments and missing keys", async () => {
  enabled = false;
  await loadAccount();
  vi.stubEnv("VITE_PUBLIC_RIDGE_PUBLISHABLE_KEY", "");
  await identifyVisit();
  expect(identify).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it("drops an in-flight scan on account change", async () => {
  useAccountStore.setState({ user: visitor, sessionStatus: "checked" });
  identify.mockImplementationOnce(async () => {
    useAccountStore.setState({ user: { ...visitor, id: "someone-else" } });
    return proof;
  });
  await identifyVisit(visitor.id);
  expect(identify).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled();
});

it("isolates SDK failures without leaking details or retrying", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  identify.mockRejectedValueOnce(new Error("private detail"));
  await identifyVisit();
  expect(warn.mock.calls.flat().join(" ")).not.toContain("private detail");
  expect(identify).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled();
});
