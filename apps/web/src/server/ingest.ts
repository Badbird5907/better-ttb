// Keep analytics requests separate from app cookies and authentication headers.
export function proxyIngest(request: Request): Promise<Response> | undefined {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/ingest/")) return;

  url.pathname = url.pathname.slice("/ingest".length);
  const asset = /^\/(static|array)\//.test(url.pathname);
  const eu = import.meta.env.VITE_PUBLIC_POSTHOG_HOST?.startsWith("https://eu.");
  url.host = `${eu ? "eu" : "us"}${asset ? "-assets" : ""}.i.posthog.com`;
  url.protocol = "https:";
  url.port = "";

  const headers = new Headers();
  for (const name of ["accept", "content-type", "content-encoding", "user-agent", "if-none-match"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) headers.set("x-forwarded-for", ip);

  return fetch(url, {
    method: request.method,
    body: request.body,
    headers,
    redirect: "manual",
  }).then((upstream) => {
    const response = new Response(upstream.body, upstream);
    response.headers.delete("set-cookie");
    response.headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  });
}
