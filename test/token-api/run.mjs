// Contract test for the token API: POST /api/users/:userName/pages (T1-T13 in
// docs/rebuild/03-roadmap.md, C-01-C-15 in docs/rebuild/02-migration-plan.md).
//
// Each case is checked twice:
// 1. against the written contract (status, body, Content-Type, fields), and
// 2. against test/token-api/golden.json, the responses of the old Next.js app recorded with --record.
//
// Usage (fixture pages from test/pageinfo/server.mjs on :8790):
//   node test/pageinfo/server.mjs &
//   node test/token-api/run.mjs --target new --app http://localhost:3001
//   node test/token-api/run.mjs --target old --app http://localhost:3100 --record   # old app only
// --target picks how the test users are seeded / pages marked read (see db.mjs).
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { createDbAdapter, users } from "./db.mjs";

const { values: args } = parseArgs({
  options: {
    target: { type: "string", default: "new" },
    app: { type: "string", default: "http://localhost:3001" },
    fixture: { type: "string", default: "http://127.0.0.1:8790" },
    record: { type: "boolean", default: false },
  },
});
const app = args.app.replace(/\/$/, "");
const base = args.fixture.replace(/\/$/, "");
const goldenPath = new URL("./golden.json", import.meta.url);
const db = createDbAdapter(args.target);

const pub = users.public;
const priv = users.private;
const bearer = (token) => `Bearer ${token}`;
const json = (value) => JSON.stringify(value);

// POST /api/users/:name/pages. `body` is sent as-is (string) or omitted when undefined.
const post = async (name, { authorization, body, contentType = "application/json" } = {}) => {
  const headers = {};
  if (authorization !== undefined) headers.Authorization = authorization;
  if (contentType !== null) headers["Content-Type"] = contentType;
  const res = await fetch(`${app}/api/users/${name}/pages`, { method: "POST", headers, body });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: res.status, contentType: res.headers.get("content-type"), text, json: parsed };
};
const add = (url, { name = pub.name, token = pub.token } = {}) =>
  post(name, { authorization: bearer(token), body: json({ url }) });

const listUnread = async (name) => {
  const res = await fetch(`${app}/api/users/${name}/pages?read=0&perPage=100`);
  return res.json();
};

// Golden form of a response: fixture origin -> {base}, ids and timestamps -> placeholders.
const normalize = (r) => {
  if (!r) return r;
  const text = r.text
    .split(base)
    .join("{base}")
    .replace(/"id": "[^"]+"/g, `"id": "<id>"`)
    .replace(/"createdAt": "\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"/g, `"createdAt": "<iso>"`);
  // Content-Type: compare the media type and charset spelling-insensitively.
  const contentType = r.contentType?.toLowerCase().replace(/;\s*/g, "; ") ?? null;
  return { status: r.status, contentType, text };
};

// ----- expectations -----
const FIELDS = ["id", "url", "title", "description", "image", "createdAt"];
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

const expectCreated = (r, fields = {}) => {
  const errors = [];
  if (r.status !== 201) errors.push(`status ${r.status}, want 201`);
  if (r.contentType !== "application/json") errors.push(`content-type ${r.contentType}, want application/json`);
  if (!r.json) return [...errors, `body is not JSON: ${r.text.slice(0, 200)}`];
  if (json(Object.keys(r.json)) !== json(FIELDS)) errors.push(`keys ${json(Object.keys(r.json))}, want ${json(FIELDS)}`);
  if (r.text !== JSON.stringify(r.json, null, 2)) errors.push("body is not JSON.stringify(page, null, 2)");
  if (typeof r.json.id !== "string" || !r.json.id) errors.push("id is not a non-empty string");
  if (!ISO.test(r.json.createdAt ?? "")) errors.push(`createdAt ${r.json.createdAt} is not toISOString()`);
  if (typeof r.json.title !== "string") errors.push("title is not a string");
  if (typeof r.json.description !== "string") errors.push("description is not a string");
  if (r.json.image !== null && typeof r.json.image !== "string") errors.push("image is not string | null");
  for (const [k, v] of Object.entries(fields)) {
    if (r.json[k] !== v) errors.push(`${k} = ${json(r.json[k])}, want ${json(v)}`);
  }
  return errors;
};
const expectStatus = (r, status, text) => {
  const errors = [];
  if (r.status !== status) errors.push(`status ${r.status}, want ${status}`);
  if (text !== undefined && r.text !== text) errors.push(`body ${json(r.text)}, want ${json(text)}`);
  return errors;
};
const expectEmpty = (r, status) => [
  ...expectStatus(r, status, ""),
  ...(r.contentType ? [`content-type ${r.contentType}, want none`] : []),
];
const expectFetchFailed = (r) => [
  ...expectStatus(r, 500, "Failed to fetch the page"),
  ...(r.contentType?.startsWith("text/plain") ? [] : [`content-type ${r.contentType}, want text/plain`]),
];

// ----- cases -----
// `run` returns { responses: { label: response }, errors: string[] }.
const cases = [
  {
    id: "T1",
    title: "new URL with the right token -> 201, 6 fields, indent 2 (C-01)",
    run: async () => {
      const r = await add(`${base}/basic`);
      return {
        responses: { add: r },
        errors: expectCreated(r, {
          url: `${base}/basic`,
          title: "Basic page",
          description: "A basic description",
          image: `${base}/images/og.png`,
        }),
      };
    },
  },
  {
    id: "T2",
    title: "re-adding a read page -> 201, same id, newer createdAt, back on top of Unread (C-02)",
    run: async () => {
      const url = `${base}/og-only`;
      const first = await add(url);
      db.markRead(pub.id, url);
      await new Promise((r) => setTimeout(r, 20));
      const again = await add(url);
      const unread = await listUnread(pub.name);
      const errors = [...expectCreated(first), ...expectCreated(again, { url, title: "Only OG title" })];
      if (first.json && again.json) {
        if (again.json.id !== first.json.id) errors.push("id changed on re-add");
        if (!(again.json.createdAt > first.json.createdAt)) errors.push("createdAt was not updated");
      }
      const top = unread.pages?.[0];
      if (top?.url !== url || top.readAt !== null) errors.push(`unread top is ${json(top)}, want ${url} with readAt null`);
      return { responses: { first, again }, errors };
    },
  },
  {
    id: "T3",
    title: "redirecting URL -> url is the final URL (C-03)",
    run: async () => {
      // The target page has no <html>, so (like happy-dom) there is no head and the title is "".
      const relative = await add(`${base}/redirect-relative/a/b`);
      const cookies = await add(`${base}/cookie/1`);
      const errors = [
        ...expectCreated(relative, { url: `${base}/redirect-relative/c?x=1`, title: "" }),
        ...expectCreated(cookies, { title: "cookie final" }),
      ];
      if (!cookies.json?.url?.startsWith(`${base}/cookie/final?`)) errors.push(`cookie chain url ${cookies.json?.url}`);
      return { responses: { relative, cookies }, errors };
    },
  },
  {
    id: "T4",
    title: "wrong / missing / empty token -> 401, empty body (C-04, C-05)",
    run: async () => {
      const body = json({ url: `${base}/basic` });
      const wrong = await post(pub.name, { authorization: bearer("wrong"), body });
      const missing = await post(pub.name, { body });
      const empty = await post(pub.name, { authorization: "", body });
      const otherUsers = await post(pub.name, { authorization: bearer(priv.token), body });
      const doubled = await post(pub.name, { authorization: `Bearer Bearer ${pub.token}`, body });
      const responses = { wrong, missing, empty, otherUsers, doubled };
      return { responses, errors: Object.entries(responses).flatMap(([k, r]) => expectEmpty(r, 401).map((e) => `${k}: ${e}`)) };
    },
  },
  {
    id: "T5",
    title: "token without the Bearer prefix -> accepted (C-06)",
    run: async () => {
      const r = await post(pub.name, { authorization: pub.token, body: json({ url: `${base}/shortcut-icon` }) });
      // "Bearer " is removed wherever it first appears, so "x" + "Bearer " + token -> "x" + token (401).
      const prefixed = await post(pub.name, { authorization: `xBearer ${pub.token}`, body: json({ url: `${base}/shortcut-icon` }) });
      return {
        responses: { bare: r, prefixed },
        errors: [...expectCreated(r, { title: "Shortcut", image: null }), ...expectEmpty(prefixed, 401).map((e) => `prefixed: ${e}`)],
      };
    },
  },
  {
    id: "T6",
    title: "unknown user -> 404 (C-08)",
    run: async () => {
      const r = await post("tokentest-nobody", { authorization: bearer(pub.token), body: json({ url: `${base}/basic` }) });
      const noAuth = await post("tokentest-nobody", { body: "{bad" });
      return { responses: { withToken: r, noAuth }, errors: [...expectEmpty(r, 404), ...expectEmpty(noAuth, 404).map((e) => `noAuth: ${e}`)] };
    },
  },
  {
    id: "T7",
    title: "page that cannot be fetched -> 500 'Failed to fetch the page' (C-11)",
    run: async () => {
      const refused = await add("http://127.0.0.1:1/");
      const emptyBody = await add(`${base}/empty`);
      const loop = await add(`${base}/loop`);
      const noLocation = await add(`${base}/redirect-no-location`);
      const notUrl = await add("not a url");
      const responses = { refused, emptyBody, loop, noLocation, notUrl };
      return { responses, errors: Object.entries(responses).flatMap(([k, r]) => expectFetchFailed(r).map((e) => `${k}: ${e}`)) };
    },
  },
  {
    id: "T8",
    title: "PageInfo extraction through the API (full comparison: test/pageinfo) (C-14, C-14a, C-14b)",
    run: async () => {
      const entities = await add(`${base}/entities-attr`);
      const dataIcon = await add(`${base}/data-icon`);
      const noTitle = await add(`${base}/no-title`);
      return {
        responses: { entities, dataIcon, noTitle },
        errors: [
          ...expectCreated(entities, { title: "Entities in attributes" }),
          ...expectCreated(dataIcon, { title: "Data icon", image: "data:," }),
          ...expectCreated(noTitle, { title: "", description: "", image: null }),
        ],
      };
    },
  },
  {
    id: "T9",
    title: "private user with the right token -> 201 (C-10)",
    run: async () => {
      const r = await add(`${base}/basic`, { name: priv.name, token: priv.token });
      return { responses: { add: r }, errors: expectCreated(r, { url: `${base}/basic`, title: "Basic page" }) };
    },
  },
  {
    id: "T10",
    title: "lowercase 'bearer ' -> 401 (C-07)",
    run: async () => {
      const r = await post(pub.name, { authorization: `bearer ${pub.token}`, body: json({ url: `${base}/basic` }) });
      const upper = await post(pub.name, { authorization: `BEARER ${pub.token}`, body: json({ url: `${base}/basic` }) });
      return { responses: { lower: r, upper }, errors: [...expectEmpty(r, 401), ...expectEmpty(upper, 401).map((e) => `upper: ${e}`)] };
    },
  },
  {
    id: "T11",
    title: "user name in a different case -> 404 (C-09)",
    run: async () => {
      const r = await post("TokenTest", { authorization: bearer(pub.token), body: json({ url: `${base}/basic` }) });
      return { responses: { add: r }, errors: expectEmpty(r, 404) };
    },
  },
  {
    id: "T12",
    title: "page answering 4xx / 5xx -> 201 with that page's title (C-13)",
    run: async () => {
      const notFound = await add(`${base}/status-404`);
      const serverError = await add(`${base}/status-500`);
      const viaRedirect = await add(`${base}/redirect-to-404`);
      return {
        responses: { notFound, serverError, viaRedirect },
        errors: [
          ...expectCreated(notFound, { url: `${base}/status-404`, title: "Not Found Page" }),
          ...expectCreated(serverError, { url: `${base}/status-500`, title: "Server Error Page" }),
          ...expectCreated(viaRedirect, { url: `${base}/status-404`, title: "Not Found Page" }),
        ],
      };
    },
  },
  {
    id: "T13",
    title: "URL with a fragment -> same saved URL as the old app (C-15)",
    run: async () => {
      const direct = await add(`${base}/multi-title#section-1`);
      const viaRedirect = await add(`${base}/redirect-fragment`);
      // Recorded from the old app: the fragment is kept, both as given and from a Location header.
      return {
        responses: { direct, viaRedirect },
        errors: [
          ...expectCreated(direct, { url: `${base}/multi-title#section-1` }),
          ...expectCreated(viaRedirect, { url: `${base}/basic#frag` }),
        ],
      };
    },
  },
  {
    id: "C-12",
    title: "malformed bodies: invalid / empty JSON, null, missing / non-string url, Content-Type",
    run: async () => {
      const auth = bearer(pub.token);
      const invalidJson = await post(pub.name, { authorization: auth, body: "{bad" });
      const emptyBody = await post(pub.name, { authorization: auth });
      const nullBody = await post(pub.name, { authorization: auth, body: "null" });
      const numberBody = await post(pub.name, { authorization: auth, body: "1" });
      const noUrl = await post(pub.name, { authorization: auth, body: "{}" });
      const numberUrl = await post(pub.name, { authorization: auth, body: json({ url: 123 }) });
      const nullUrl = await post(pub.name, { authorization: auth, body: json({ url: null }) });
      const noContentType = await post(pub.name, { authorization: auth, body: json({ url: `${base}/meta-uppercase` }), contentType: null });
      const textPlain = await post(pub.name, { authorization: auth, body: json({ url: `${base}/uppercase-tags` }), contentType: "text/plain" });
      const form = await post(pub.name, { authorization: auth, body: `url=${encodeURIComponent(`${base}/basic`)}`, contentType: "application/x-www-form-urlencoded" });
      const responses = { invalidJson, emptyBody, nullBody, numberBody, noUrl, numberUrl, nullUrl, noContentType, textPlain, form };
      const errors = [
        ...expectEmpty(invalidJson, 500).map((e) => `invalidJson: ${e}`),
        ...expectEmpty(emptyBody, 500).map((e) => `emptyBody: ${e}`),
        ...expectEmpty(form, 500).map((e) => `form: ${e}`),
        ...Object.entries({ nullBody, numberBody, noUrl, numberUrl, nullUrl }).flatMap(([k, r]) => expectFetchFailed(r).map((e) => `${k}: ${e}`)),
        ...expectCreated(noContentType, { title: "Upper" }).map((e) => `noContentType: ${e}`),
        ...expectCreated(textPlain, { title: "Upper tags" }).map((e) => `textPlain: ${e}`),
      ];
      return { responses, errors };
    },
  },
];

// Differences from the old app that are accepted. Key: "<case id>.<response label>".
const knownDifferences = new Map([
  // Same as "{base}/cookie/1" in test/pageinfo/compare.mjs: Workers' fetch drops a header with an empty
  // value, so hops without cookies send no Cookie header (old: "Cookie: "). This fixture echoes the
  // header into the redirect URL ("" vs "<none>"), so the saved URL differs; the cookie values match.
  ["T3.cookies", "no Cookie header instead of an empty one (known PageInfo difference)"],
]);

// ----- main -----
db.seed();
const golden = args.record ? {} : JSON.parse(readFileSync(goldenPath, "utf8"));
const results = {};
let pass = 0;
let fail = 0;
let known = 0;
for (const c of cases) {
  let outcome;
  try {
    outcome = await c.run();
  } catch (error) {
    outcome = { responses: {}, errors: [`threw: ${error?.stack ?? error}`] };
  }
  const normalized = Object.fromEntries(Object.entries(outcome.responses).map(([k, r]) => [k, normalize(r)]));
  results[c.id] = normalized;

  const errors = [...outcome.errors];
  const knownHere = [];
  if (!args.record) {
    for (const [label, actual] of Object.entries(normalized)) {
      const expected = golden[c.id]?.[label];
      if (json(actual) === json(expected)) continue;
      const line = `golden ${label}:\n      old: ${json(expected)}\n      new: ${json(actual)}`;
      if (knownDifferences.has(`${c.id}.${label}`)) knownHere.push(`${line}\n      (${knownDifferences.get(`${c.id}.${label}`)})`);
      else errors.push(line);
    }
  }
  if (errors.length) {
    fail++;
    console.log(`FAIL ${c.id} ${c.title}\n${errors.map((e) => `    - ${e}`).join("\n")}`);
  } else {
    pass++;
    console.log(`ok   ${c.id} ${c.title}`);
  }
  if (knownHere.length) {
    known++;
    console.log(`     KNOWN DIFFERENCE\n${knownHere.map((e) => `    - ${e}`).join("\n")}`);
  }
}

if (args.record) {
  writeFileSync(goldenPath, JSON.stringify(results, null, 2) + "\n");
  console.log(`\nrecorded ${Object.keys(results).length} cases to ${goldenPath.pathname}`);
}
console.log(`\n${pass} passed, ${fail} failed${args.record ? "" : `, ${known} with known differences`} (${cases.length} cases, target=${args.target}, app=${app})`);
process.exitCode = fail ? 1 : 0;
