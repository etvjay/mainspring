/** Minimal HTTP helper for the proofs: no key handling, one token per role. */
export function makeCall(base: string) {
  return async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method === "POST") {
      const token = path.endsWith("/evaluate")
        ? (process.env.API_TOKEN_VERIFIER ?? process.env.API_TOKEN ?? "")
        : (process.env.API_TOKEN_PARTY ?? process.env.API_TOKEN ?? "");
      if (token) headers["x-api-token"] = token;
    }
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json()) as T & { error?: string };
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${json.error ?? JSON.stringify(json)}`);
    return json;
  };
}
