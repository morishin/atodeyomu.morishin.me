// Small view helpers shared by the list page (src/user-page.tsx) and the settings routes (src/account.tsx).
import type { Context } from "hono";

import type { AppEnv } from "../env";
import { CheckIcon, CircleCheckIcon, CircleXIcon, CopyIcon, XIcon } from "./icons";

export type Toast = { type: "success" | "error"; message: string };

// Old toast icons: CircleCheck for success, CircleX for error (the same Lucide icons, see ./icons).
const ToastIcon = ({ type }: { type: Toast["type"] }) =>
  type === "success" ? <CircleCheckIcon class="toast-icon" /> : <CircleXIcon class="toast-icon" />;

export const ToastView = ({ toast }: { toast: Toast | null }) =>
  toast ? (
    <div class={`toast toast-${toast.type}`} role={toast.type === "error" ? "alert" : "status"}>
      <ToastIcon type={toast.type} />
      {toast.message}
    </div>
  ) : null;

// Park-style modal dialog: a native popover (no JS), opened by a `popovertarget` button.
// Its open / close motion is in public/styles/components/dialog.css.
export const Dialog = ({
  id,
  title,
  description,
  wide,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  wide?: boolean;
  children?: unknown;
}) => (
  <div id={id} popover="auto" class={wide ? "dialog dialog-wide" : "dialog"} role="dialog" aria-labelledby={`${id}-title`}>
    <button type="button" class="button button-ghost button-icon dialog-close" popovertarget={id} popovertargetaction="hide" aria-label="Close Dialog" title="Close">
      <XIcon />
    </button>
    <h2 id={`${id}-title`} class="dialog-title">
      {title}
    </h2>
    {description ? <p class="dialog-description">{description}</p> : null}
    {children}
  </div>
);

// Copy button for a read-only field (old Ark UI Clipboard): copies the element with id `target`.
// The copy icon turns into a check for 1.5 s; the click handler is COPY_SCRIPT in src/views/renderer.tsx.
export const CopyButton = ({ target, label }: { target: string; label: string }) => (
  <button type="button" class="button button-subtle button-icon copy-button" data-copy={target} aria-label={label} title={label}>
    <CopyIcon class="copy-idle" />
    <CheckIcon class="copy-done" />
  </button>
);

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
