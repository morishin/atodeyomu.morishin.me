import { Hono } from "hono";

import type { AppEnv } from "./env";
import { renderer } from "./views/renderer";

const app = new Hono<AppEnv>();

app.use("*", renderer);

app.get("/", (c) =>
  c.render(
    <section class="card">
      <h1>ato de yomu</h1>
      <p>Save web pages to read later. (Rebuild in progress.)</p>
    </section>,
    { title: "ato de yomu" },
  ),
);

export default app;
