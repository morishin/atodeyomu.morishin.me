// Small view helpers shared by the list page (src/user-page.tsx) and the settings routes (src/account.tsx).
import type { Context } from "hono";

import type { AppEnv } from "../env";

export type Toast = { type: "success" | "error"; message: string };

export const ToastView = ({ toast }: { toast: Toast | null }) =>
  toast ? (
    <div class={`toast toast-${toast.type}`} role={toast.type === "error" ? "alert" : "status"}>
      {toast.message}
    </div>
  ) : null;

// <hx-partial> is htmx 4's multi-target response element (converted to <template hx type="partial">).
export const Partial = ({ target, swap, children }: { target: string; swap: string; children?: unknown }) =>
  // hono/jsx accepts unknown lowercase tags as intrinsic elements.
  <hx-partial hx-target={target} hx-swap={swap}>
    {children}
  </hx-partial>;

// A response that only shows a toast (the element that sent the request is left as is).
export const toastOnly = (c: Context<AppEnv>, toast: Toast | null) => {
  c.header("HX-Reswap", "none");
  return c.html(
    <Partial target="#toast" swap="innerHTML">
      <ToastView toast={toast} />
    </Partial>,
  );
};

export const isHtmx = (c: Context<AppEnv>) => c.req.header("HX-Request") === "true";
