import { afterEach, expect, it, vi } from "vitest";
import { useAccountStore } from "@/stores/account";
import { observeAccountAnalytics } from "./account-analytics";

const user = { id: "student", email: "private@example.com", pictures: [] };
function observe(googleReturn = false) {
  const client = {
    capture: vi.fn(),
    identify: vi.fn(),
    reset: vi.fn(),
    get_property: vi.fn(),
  };
  const stop = observeAccountAnalytics(client, googleReturn);
  return { client, stop };
}

afterEach(() => useAccountStore.setState(useAccountStore.getInitialState(), true));

it("identifies a returning session by ID alone without counting a login", () => {
  const { client, stop } = observe();
  useAccountStore.setState({ user, sessionStatus: "checked" });
  useAccountStore.setState({ user: { ...user } });
  stop();
  expect(client.identify.mock.calls).toEqual([["student"]]);
  expect(client.capture).not.toHaveBeenCalled();
});

it("records Google sign-in once after confirmation and logout before reset", () => {
  const { client, stop } = observe(true);
  useAccountStore.setState({ user, sessionStatus: "checked" });
  client.get_property.mockReturnValue(user.id);
  useAccountStore.setState({ sync: "saving" });
  useAccountStore.setState({ user: null, sessionStatus: "signed-out" });
  stop();
  expect(client.capture.mock.calls).toEqual([["signed_in", { method: "google" }], ["signed_out"]]);
  expect(client.capture.mock.invocationCallOrder[1]).toBeLessThan(client.reset.mock.invocationCallOrder[0]!);
});

it("clears stale identity without reporting a failed redirect or expired session as a login", () => {
  const { client, stop } = observe(true);
  client.get_property.mockReturnValue("previous");
  useAccountStore.setState({ sessionStatus: "checked" });
  client.get_property.mockReturnValue(undefined);
  useAccountStore.setState({ user });
  stop();
  expect(client.reset).toHaveBeenCalledOnce();
  expect(client.capture).not.toHaveBeenCalled();
});
