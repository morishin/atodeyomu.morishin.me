// Profile pictures on R2 (decision 6). Old app: Vercel Blob, `put(name, file, { access: "public" })`,
// and User.image = the blob's public URL (docs/rebuild/00-inventory.md 2.2, 2.3, 3.6).
//
// - Object key: `{userName}-{epochMs}.{ext}` like the old blob name. The username is reduced to
//   [A-Za-z0-9_-] (auto-generated names can contain "." etc.), and the extension comes from the
//   detected image type, not from the uploaded file name.
// - Checks (new: the old app had none on the server): at most 5 MiB (old Server Action body limit
//   "5mb"), and only JPEG / PNG / GIF / WebP, detected from the file's first bytes. SVG is refused:
//   it can carry scripts and the images are served from the app's own origin.
// - User.image = `${IMAGES_PUBLIC_BASE_URL}/${key}`. Without IMAGES_PUBLIC_BASE_URL it is
//   `{request origin}/images/{key}`, served by the Worker below (GET /images/:key). In production the
//   base can instead be an R2 custom domain (e.g. https://img.atodeyomu.morishin.me), see decision 8.
// - Like the old app, the previous picture is not deleted when a new one is uploaded.
import { Hono } from "hono";

import type { AppEnv, Bindings } from "./env";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const IMAGE_TYPES = [
  { type: "image/jpeg", ext: "jpg", magic: (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    type: "image/png",
    ext: "png",
    magic: (b: Uint8Array) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v),
  },
  { type: "image/gif", ext: "gif", magic: (b: Uint8Array) => ascii(b, 0, 4) === "GIF8" },
  { type: "image/webp", ext: "webp", magic: (b: Uint8Array) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP" },
] as const;

const ascii = (b: Uint8Array, start: number, end: number) => String.fromCharCode(...b.subarray(start, end));

const KEY_PATTERN = /^[A-Za-z0-9_-]+-\d+\.(jpg|png|gif|webp)$/;

export type ImageError = "empty" | "tooLarge" | "unsupportedType";

export const detectImageType = (bytes: Uint8Array) => IMAGE_TYPES.find((t) => t.magic(bytes)) ?? null;

export const imagePublicBaseUrl = (env: Bindings, requestUrl: string): string =>
  (env.IMAGES_PUBLIC_BASE_URL || `${new URL(requestUrl).origin}/images`).replace(/\/+$/, "");

// Validate and store one picture. Returns the public URL, or the reason it was refused.
export const storeProfilePicture = async (
  env: Bindings,
  requestUrl: string,
  userName: string,
  bytes: Uint8Array,
): Promise<{ ok: true; url: string; key: string; contentType: string } | { ok: false; error: ImageError }> => {
  if (bytes.byteLength === 0) return { ok: false, error: "empty" };
  if (bytes.byteLength > MAX_IMAGE_BYTES) return { ok: false, error: "tooLarge" };
  const detected = detectImageType(bytes);
  if (!detected) return { ok: false, error: "unsupportedType" };
  const key = `${userName.replace(/[^A-Za-z0-9_-]/g, "_")}-${Date.now()}.${detected.ext}`;
  await env.IMAGES.put(key, bytes, {
    httpMetadata: { contentType: detected.type, cacheControl: "public, max-age=31536000, immutable" },
  });
  return { ok: true, url: `${imagePublicBaseUrl(env, requestUrl)}/${key}`, key, contentType: detected.type };
};

// GET /images/:key — serve a picture from R2 (local development, and production when no R2 custom
// domain is used). Keys are unique per upload, so responses are cacheable for a year.
export const images = new Hono<AppEnv>();

images.get("/:key", async (c) => {
  const key = c.req.param("key");
  if (!KEY_PATTERN.test(key)) return c.notFound();
  const object = await c.env.IMAGES.get(key, { onlyIf: c.req.raw.headers });
  if (!object) return c.notFound();
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  // onlyIf matched (e.g. If-None-Match): metadata only, no body.
  if (!("body" in object)) return new Response(null, { status: 304, headers });
  return new Response(object.body, { headers });
});
