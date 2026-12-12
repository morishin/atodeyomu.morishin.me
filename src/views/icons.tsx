// Lucide icons (lucide-static 0.427.0, the version the old app used via lucide-react), as one SVG sprite
// served from /icons/lucide-0.427.0.svg. Size and color come from CSS (currentColor, 1em by default).
import type { FC } from "hono/jsx";

type IconProps = { class?: string };

const SPRITE = "/icons/lucide-0.427.0.svg";

const icon = (name: string): FC<IconProps> => (props) => (
  <svg
    class={props.class ? `icon ${props.class}` : "icon"}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <use href={`${SPRITE}#${name}`} />
  </svg>
);

export const RssIcon = icon("rss");
export const EllipsisIcon = icon("ellipsis");
export const SettingsIcon = icon("settings");
export const LogOutIcon = icon("log-out");
export const ChevronsLeftRightEllipsisIcon = icon("chevrons-left-right-ellipsis");
export const LogInIcon = icon("log-in");
export const HomeIcon = icon("house");
export const GlobeIcon = icon("globe");
export const LockIcon = icon("lock");
export const CheckIcon = icon("check");
export const CheckCheckIcon = icon("check-check");
export const LinkIcon = icon("link");
export const PlusIcon = icon("plus");
export const UndoIcon = icon("undo");
export const XIcon = icon("x");
export const CopyIcon = icon("copy");
export const RefreshCcwIcon = icon("refresh-ccw");
export const ArrowRightIcon = icon("arrow-right");
export const CircleCheckIcon = icon("circle-check");
export const CircleXIcon = icon("circle-x");
export const LibraryBigIcon = icon("library-big");
export const BookOpenCheckIcon = icon("book-open-check");
export const ShareIcon = icon("share");
export const KeyRoundIcon = icon("key-round");
export const GiftIcon = icon("gift");
