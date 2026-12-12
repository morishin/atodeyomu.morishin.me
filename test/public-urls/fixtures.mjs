// Test data for the public URL contract test (test/public-urls/run.mjs) and its golden generator
// (golden.mjs). Fixed ids and timestamps so the RSS / sitemap output is reproducible.
//
// Seeded into the local D1 only (`wrangler d1 execute atodeyomu-local --local`). Never --remote.
import { execFileSync } from "node:child_process";

const T0 = Date.UTC(2024, 0, 15, 9, 30, 0, 123); // 2024-01-15T09:30:00.123Z

export const users = {
  // Public, registered, with a profile image.
  pub: {
    id: "pubtest-user",
    name: "pubtest",
    email: "pubtest@example.test",
    image: "https://example.com/avatar.png",
    private: false,
    registerCompleted: true,
    updatedAt: T0 + 86_400_000,
  },
  // Private, registered.
  priv: {
    id: "pubtest-private-user",
    name: "pubtestprivate",
    email: "pubtestprivate@example.test",
    image: null,
    private: true,
    registerCompleted: true,
    updatedAt: T0,
  },
  // Public, not registered yet (left out of the sitemap), no image (default OG image).
  unreg: {
    id: "pubtest-unregistered-user",
    name: "pubtestunreg",
    email: "pubtestunreg@example.test",
    image: null,
    private: false,
    registerCompleted: false,
    updatedAt: T0,
  },
};

const page = (id, userId, { title, description = "", url, image = null, createdAt, readAt = null }) => ({
  id,
  userId,
  title,
  description,
  url,
  image,
  createdAt,
  readAt,
});

// pubtest: 25 unread (more than one 20-item page), 3 read. Titles / descriptions cover XML escaping,
// "]]>" in CDATA, an empty title ("No title"), an empty description (left out), and Japanese.
const pubUnread = [
  page("pt-u01", users.pub.id, {
    title: `Hello & <World> "q" 'a'`,
    description: "desc ]]> end & more",
    url: "https://example.com/a?x=1&y='2'",
    createdAt: T0 + 30_000,
  }),
  page("pt-u02", users.pub.id, { title: "", description: "", url: "https://example.com/b", createdAt: T0 + 29_000 }),
  page("pt-u03", users.pub.id, {
    title: "日本語のタイトル",
    description: "説明文",
    url: "https://example.jp/c",
    image: "https://example.jp/c.png",
    createdAt: T0 + 28_000,
  }),
  ...Array.from({ length: 22 }, (_, i) =>
    page(`pt-u${String(i + 4).padStart(2, "0")}`, users.pub.id, {
      title: `Unread ${i + 4}`,
      description: `Description ${i + 4}`,
      url: `https://example.com/unread/${i + 4}`,
      createdAt: T0 + 27_000 - i * 1000,
    }),
  ),
];
const pubRead = [
  page("pt-r01", users.pub.id, { title: "Read one", description: "d1", url: "https://example.com/r1", createdAt: T0 + 100, readAt: T0 + 50_000 }),
  // Same readAt: createdAt desc decides (r03 before r02).
  page("pt-r02", users.pub.id, { title: "Read two", url: "https://example.com/r2", createdAt: T0 + 200, readAt: T0 + 40_000 }),
  page("pt-r03", users.pub.id, { title: "Read three", url: "https://example.com/r3", createdAt: T0 + 300, readAt: T0 + 40_000 }),
];

export const pages = [
  ...pubUnread,
  ...pubRead,
  page("pp-u01", users.priv.id, { title: "Private page", url: "https://example.com/private", createdAt: T0 }),
  page("pn-u01", users.unreg.id, { title: "Unregistered user's page", url: "https://example.com/unreg", createdAt: T0 }),
];

// Expected list order (readAt desc, createdAt desc).
export const orderedIds = (userId, isRead) =>
  pages
    .filter((p) => p.userId === userId && (p.readAt !== null) === isRead)
    .sort((a, b) => (b.readAt ?? 0) - (a.readAt ?? 0) || b.createdAt - a.createdAt)
    .map((p) => p.id);

const q = (v) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

export const seedSql = () => {
  const list = Object.values(users);
  const ids = list.map((u) => q(u.id)).join(", ");
  const userRows = list
    .map(
      (u, i) =>
        `(${q(u.id)}, ${q(u.name)}, ${q(u.email)}, 1, ${q(u.image)}, ${u.private ? 1 : 0}, ${q(`pubtest-token-${i}`)}, ${u.registerCompleted ? 1 : 0}, ${T0}, ${u.updatedAt})`,
    )
    .join(", ");
  const pageRows = pages
    .map((p) => `(${q(p.id)}, ${q(p.userId)}, ${q(p.url)}, ${q(p.title)}, ${q(p.description)}, ${q(p.image)}, ${q(p.readAt)}, ${p.createdAt})`)
    .join(", ");
  return (
    `DELETE FROM page WHERE userId IN (${ids}); DELETE FROM session WHERE userId IN (${ids}); DELETE FROM user WHERE id IN (${ids}); ` +
    `INSERT INTO user (id, name, email, emailVerified, image, private, personalAccessToken, registerCompleted, createdAt, updatedAt) VALUES ${userRows}; ` +
    `INSERT INTO page (id, userId, url, title, description, image, readAt, createdAt) VALUES ${pageRows};`
  );
};

export const seed = () =>
  execFileSync("npx", ["wrangler", "d1", "execute", "atodeyomu-local", "--local", "--command", seedSql()], {
    stdio: ["ignore", "pipe", "pipe"],
  });
