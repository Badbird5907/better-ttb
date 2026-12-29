// @vitest-environment happy-dom
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { FeedbackDialog } from "./feedback-dialog";

let root: Root;
const submit = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const transport = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", transport);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await React.act(() => root.unmount());
  document.body.replaceChildren();
  transport.mockReset();
  vi.unstubAllGlobals();
});

async function open(initialEmail = "") {
  await React.act(() => root.render(
    <FeedbackDialog initialEmail={initialEmail} onClose={() => {}} returnFocusRef={{ current: null }} />,
  ));
}

async function fill(selector: string, value: string) {
  const field = document.querySelector(selector)!;
  await React.act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("asks for a code only when the local part or domain changes", async () => {
  await open("Alice@Example.org");
  await fill('input[type="email"]', "Alice@example.org");
  expect(submit().textContent).toBe("Send feedback");
  await fill('input[type="email"]', "alice@example.org");
  expect(submit().textContent).toBe("Email me a code");
});

it("keeps the draft and explains how to retry if delivery fails after verification", async () => {
  transport
    .mockResolvedValueOnce(Response.json({ challenge: "test" }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ error: "delivery" }, { status: 502 }));
  await open();
  await fill('input[type="email"]', "me@example.org");
  await fill("textarea", "A suggestion");
  await React.act(async () => submit().click());
  await fill('input[autocomplete="one-time-code"]', "012345");
  await React.act(async () => submit().click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("request a new code");
  expect(document.querySelector("textarea")!.value).toBe("A suggestion");
  expect(submit().textContent).toBe("Email me a code");
});

it("prefills the account address and keeps the draft on failure", async () => {
  transport.mockResolvedValueOnce(Response.json({ error: "delivery" }, { status: 502 }));
  await open("me@example.org");
  expect(document.querySelector("input")!.value).toBe("me@example.org");
  expect(submit().disabled).toBe(true);
  await fill("textarea", "A suggestion");
  await React.act(async () => submit().click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("confirm delivery");
  expect(document.querySelector("textarea")!.value).toBe("A suggestion");
  expect(submit().disabled).toBe(false);
});

it("only confirms a guest bug report after verification and delivery", async () => {
  transport
    .mockResolvedValueOnce(Response.json({ challenge: "test" }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ sent: true }));
  await open();
  await React.act(() => document.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
  await fill('input[type="email"]', "me@example.org");
  await fill("textarea", "Bug description");
  await React.act(async () => submit().click());
  expect(document.body.textContent).toContain("Check your email");
  expect(document.body.textContent).not.toContain("Thanks for your feedback");
  await fill('input[autocomplete="one-time-code"]', "012345");
  await React.act(async () => submit().click());
  expect(JSON.parse(String(transport.mock.calls[1]?.[1]?.body))).toEqual({
    type: "bug", email: "me@example.org", message: "Bug description", challenge: "test", code: "012345",
  });
  expect(document.body.textContent).toContain("We sent a copy to me@example.org");
});
