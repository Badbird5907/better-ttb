import * as React from "react";

type Result<T> = { status: "loading" } | { status: "error" } | { status: "ready"; value: T };

export function useCourseData<T>(url: string) {
  const [response, setResponse] = React.useState<{ url: string; result: Result<T> }>();
  const [attempt, retry] = React.useReducer((i) => i + 1, 0);
  React.useEffect(() => {
    const controller = new AbortController();
    setResponse({ url, result: { status: "loading" } });
    void fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("Course data unavailable");
        const value = (await res.json()) as T;
        if (!controller.signal.aborted) setResponse({ url, result: { status: "ready", value } });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResponse({ url, result: { status: "error" } });
      });
    return () => controller.abort();
  }, [url, attempt]);
  const result: Result<T> = response?.url === url ? response.result : { status: "loading" };
  return { result, retry };
}
