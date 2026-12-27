import { afterEach, expect, it, vi } from "vitest";
import { proxyIngest } from "./ingest";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("leaves app routes alone", () => {
  expect(proxyIngest(new Request("https://ttb.evanyu.dev/ingestion"))).toBeUndefined();
});

it.each(["static/array.js", "array/project/config"])("proxies %s to the asset host", async (path) => {
  const fetch = vi.fn().mockResolvedValue(new Response("asset"));
  vi.stubGlobal("fetch", fetch);
  await proxyIngest(new Request(`https://ttb.evanyu.dev/ingest/${path}?v=1`));
  expect(fetch.mock.calls[0]![0].href).toBe(`https://us-assets.i.posthog.com/${path}?v=1`);
});

it("streams events without forwarding credentials or setting app cookies", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response("ok", {
    headers: { "set-cookie": "x=y" },
  }));
  vi.stubGlobal("fetch", fetch);
  const response = await proxyIngest(new Request("https://ttb.evanyu.dev/ingest/i/v0/e/?a=1", {
    method: "POST",
    headers: { cookie: "session=x", authorization: "Bearer private", "content-type": "application/json" },
    body: "{}",
  }));
  const [url, init] = fetch.mock.calls[0]!;
  expect(url.href).toBe("https://us.i.posthog.com/i/v0/e/?a=1");
  expect(init.method).toBe("POST");
  expect(await new Response(init.body).text()).toBe("{}");
  expect(init.headers.get("content-type")).toBe("application/json");
  expect(init.headers.has("cookie")).toBe(false);
  expect(init.headers.has("authorization")).toBe(false);
  expect(response?.headers.has("set-cookie")).toBe(false);
});
