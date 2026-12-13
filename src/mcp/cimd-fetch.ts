// Fetch transport for Client ID Metadata Documents (CIMD) on Cloudflare Workers.
//
// @better-auth/cimd/node pins the resolved IP address with node:dns / node:net, which Workers do not
// have (and the compatibility flag nodejs_compat is deliberately not enabled). This is the Workers
// replacement. What it enforces: https only, GET only, no credentials in the URL, redirects are never
// followed (`redirect: "manual"`; the 3xx response is returned and the caller rejects it), a timeout,
// and a response body limit (MAX_BYTES).
//
// KNOWN GAP: no DNS resolution / IP pinning. Workers cannot resolve a hostname themselves, so the
// "reject RFC 6890 special-use addresses" guarantee of the CIMD security boundary is not implemented
// here. Mitigations: the cimd plugin rejects non-public client_id hosts and IP literals by name
// (validateClientIdUrl), and a Worker's outbound fetch cannot reach private networks (no VPC binding is
// configured), so an internal address is unreachable from here anyway.
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

const MAX_BYTES = 5 * 1024;
const TIMEOUT_MS = 5000;

const toUrl = (input: RequestInfo | URL): URL => {
  if (typeof input === "string") return new URL(input);
  if (input instanceof URL) return input;
  return new URL(input.url);
};

export const fetchClientMetadataResource: ClientMetadataResourceFetch = async (input, init) => {
  const url = toUrl(input);
  if (url.protocol !== "https:") throw new Error("client metadata fetch: https only");
  if (url.username || url.password) throw new Error("client metadata fetch: credentials are not allowed in the URL");
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method !== "GET") throw new Error("client metadata fetch: GET only");

  const signals = [AbortSignal.timeout(TIMEOUT_MS)];
  if (init?.signal) signals.push(init.signal);
  const headers = new Headers(init?.headers);
  headers.delete("authorization");
  headers.delete("cookie");

  const res = await fetch(url.href, {
    method: "GET",
    headers,
    redirect: "manual",
    signal: AbortSignal.any(signals),
  });

  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > MAX_BYTES) {
    await res.body?.cancel();
    throw new Error("client metadata fetch: response too large");
  }
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        throw new Error("client metadata fetch: response too large");
      }
      chunks.push(value);
    }
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const headersOut = new Headers(res.headers);
  headersOut.delete("content-encoding");
  headersOut.delete("content-length");
  return new Response(res.status === 204 || res.status === 304 ? null : body, {
    status: res.status,
    statusText: res.statusText,
    headers: headersOut,
  });
};
