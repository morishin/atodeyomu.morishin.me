// Compare the new PageInfo (HTMLRewriter, via GET /dev/page-info on a local `wrangler dev` with
// DEV_LOGIN=1) with test/pageinfo/golden.json (old happy-dom implementation).
//
//   node test/pageinfo/server.mjs &            # fixture server on :8790
//   node test/pageinfo/compare.mjs [appBase] [fixtureBase]
// appBase defaults to http://localhost:3000, fixtureBase to http://127.0.0.1:8790.
import { readFileSync } from "node:fs";

import { cases } from "./cases.mjs";

const appBase = process.argv[2] ?? "http://localhost:3000";
const base = process.argv[3] ?? "http://127.0.0.1:8790";
const golden = JSON.parse(readFileSync(new URL("./golden.json", import.meta.url), "utf8"));

// Known differences, accepted (see the report / src/pages/page-info.ts).
const knownDifferences = new Set([
  // happy-dom's parser cuts an unquoted attribute value at the first character outside
  // [A-Za-z0-9-_:.$@?{}/] ("&", ",", "=", ...); HTMLRewriter keeps the whole value (HTML spec).
  // example.com's <link rel=icon href=data:,> was "data:" in the old app and is "data:," now (C-14b).
  "{base}/attr-unquoted",
  "{base}/data-icon-unquoted",
  "{base}/og-image-unquoted-query",
  // happy-dom parses tags inside <title> as elements; HTMLRewriter treats <title> as RCDATA (HTML spec).
  "{base}/title-with-tags",
  // Workers' fetch does not send a header with an empty value: the old code sent "Cookie: " (empty)
  // on the first request; the new one sends no Cookie header. Cookie values themselves match.
  "{base}/headers",
  "{base}/cookie/1",
]);

const unbase = (v) => (typeof v === "string" ? v.split(base).join("{base}") : v);
let pass = 0;
let fail = 0;
let known = 0;
for (const input of cases) {
  const url = input.replace("{base}", base);
  const res = await fetch(`${appBase}/dev/page-info?url=${encodeURIComponent(url)}`);
  const body = await res.json();
  const actual = body.ok
    ? { ok: true, value: Object.fromEntries(Object.entries(body.value).map(([k, v]) => [k, unbase(v)])) }
    : { ok: false };
  const expected = golden[input];
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  if (same) pass++;
  else if (knownDifferences.has(input)) {
    known++;
    console.log(`KNOWN ${input}\n  old: ${JSON.stringify(expected)}\n  new: ${JSON.stringify(actual)}`);
  } else {
    fail++;
    console.log(`FAIL ${input}\n  old: ${JSON.stringify(expected)}\n  new: ${JSON.stringify(actual)}${body.error ? `\n  error: ${body.error}` : ""}`);
  }
}
console.log(`\n${pass} passed, ${fail} failed, ${known} known differences (${cases.length} cases)`);
process.exitCode = fail ? 1 : 0;
