// Small view helpers shared by the list page (src/user-page.tsx) and the settings routes (src/account.tsx).
import type { Context } from "hono";

import type { AppEnv } from "../env";

export type Toast = { type: "success" | "error"; message: string };

// Old toast icons: CircleCheck for success, CircleX for error (Lucide shapes, inline SVG, currentColor).
const ToastIcon = ({ type }: { type: Toast["type"] }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="toast-icon">
    <circle cx="12" cy="12" r="10" />
    {type === "success" ? (
      <path d="m9 12 2 2 4-4" />
    ) : (
      <>
        <path d="m15 9-6 6" />
        <path d="m9 9 6 6" />
      </>
    )}
  </svg>
);

export const ToastView = ({ toast }: { toast: Toast | null }) =>
  toast ? (
    <div class={`toast toast-${toast.type}`} role={toast.type === "error" ? "alert" : "status"}>
      <ToastIcon type={toast.type} />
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
