// Landing page for signed-out visitors on `/` (locale from Accept-Language) and `/en` (English).
// Old src/app/LandingContent.tsx on main: same texts, sections and JSON-LD (SoftwareApplication +
// FAQPage). "Get Started" posts to /login (old: a link to next-auth's
// /api/auth/signin page).
import type { Locale } from "./i18n";
import { t } from "./i18n";
import type { FC } from "hono/jsx";
import {
  ArrowRightIcon,
  BookOpenCheckIcon,
  GiftIcon,
  GlobeIcon,
  KeyRoundIcon,
  LibraryBigIcon,
  LockIcon,
  RssIcon,
  ShareIcon,
} from "./views/icons";

const SITE_URL = "https://atodeyomu.morishin.me";

const faqs = (locale: Locale) => [
  {
    q: t("What is ato de yomu?", locale),
    a: t(
      "ato de yomu is a read-later / reading list app for saving web pages you want to come back to. It tracks unread and read pages, supports public profiles with RSS, and offers an API — a simple alternative to apps like Readwise Reader, Pocket, and Instapaper.",
      locale,
    ),
  },
  { q: t("Is it free?", locale), a: t("Yes. ato de yomu is free to use for everyone.", locale) },
  {
    q: t("Can I keep my reading list private?", locale),
    a: t("Yes. You can make your entire profile private, or control visibility per page.", locale),
  },
  {
    q: t("Can I follow someone else's list?", locale),
    a: t("Every public list has an RSS feed at /<username>/rss. Subscribe from any RSS reader.", locale),
  },
  {
    q: t("Does it have an API?", locale),
    a: t(
      "Yes. Each user has a personal access token and can POST to /api/users/<username>/pages to add a page. This powers Shortcuts, Alfred, and the Chrome Extension. Add \"read\": true to add it as already read.",
      locale,
    ),
  },
  {
    q: t("How is it different from Readwise, Pocket, or Instapaper?", locale),
    a: t(
      "ato de yomu focuses on one thing: a no-frills list of pages to read later, with public/private profiles and RSS built in. It doesn't highlight, summarize, or charge a subscription — it just keeps your list.",
      locale,
    ),
  },
];

export const landingJsonLd = (locale: Locale): unknown[] => [
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: t("ato de yomu", locale),
    alternateName: ["ato de yomu", "あとで読む", "後で読む"],
    description: t(
      "Save web pages to read later, track your reading history, and share your lists—or keep them private.",
      locale,
    ),
    url: SITE_URL,
    applicationCategory: "ProductivityApplication",
    operatingSystem: "Web, iOS, Android",
    inLanguage: ["ja", "en"],
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    creator: { "@type": "Person", name: "morishin", url: "https://morishin.me" },
  },
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs(locale).map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  },
];

const GetStarted = ({ locale }: { locale: Locale }) => (
  <form method="post" action="/login">
    <button type="submit" class="button button-primary button-large">
      {t("Get Started", locale)}
      <ArrowRightIcon />
    </button>
  </form>
);

const Feature = ({ title, body, faq, Icon }: { title: string; body: string; faq?: boolean; Icon?: FC<{ class?: string }> }) => (
  <div class={faq ? "card feature feature-faq" : "card feature"}>
    {Icon && <Icon class="feature-icon" />}
    <h3>{title}</h3>
    <p>{body}</p>
  </div>
);

export const Landing = ({ locale }: { locale: Locale }) => {
  const title = t("ato de yomu", locale);
  return (
    <div class="landing">
      <section class="landing-hero">
        <div class="landing-title">
          <h1>
            <a href="/">
              <LibraryBigIcon />
              {title}
            </a>
          </h1>
          {locale !== "ja" && <p class="pronunciation">/ato de jomɯ/</p>}
        </div>
        <p class="lead">{t("The read-it-later app that stays out of your way.", locale)}</p>
        <p class="muted">
          {t("Save web pages in one tap, track what you've read, and share your list—or keep it private.", locale)}
        </p>
        <div class="landing-actions">
          <GetStarted locale={locale} />
          <a class="button button-outline button-large" href="/morishin">
            {t("See Example", locale)}
          </a>
        </div>
        <img class="landing-example" src="/example_page.png" width="1250" height="1181" alt={title} />
      </section>

      <section class="landing-section">
        <h2>{t("Why ato de yomu?", locale)}</h2>
        <p class="muted">{t("A simple, fast reading list app that respects your time.", locale)}</p>
        <div class="feature-grid">
          <Feature
            Icon={BookOpenCheckIcon}
            title={t("Unread / Read tracking", locale)}
            body={t(
              "A clear inbox of unread pages and a searchable history of what you've finished. Mark all as read when you declare reading bankruptcy.",
              locale,
            )}
          />
          <Feature
            Icon={ShareIcon}
            title={t("Save from anywhere", locale)}
            body={t(
              "PWA share target, iOS Shortcuts, Chrome Extension, Alfred Workflow, or plain cURL — add pages the way that fits your workflow.",
              locale,
            )}
          />
          <Feature
            Icon={LockIcon}
            title={t("Public or private lists", locale)}
            body={t(
              "Share your reading list as a public profile, or flip one switch to make everything private. Each page can also be set public or private individually.",
              locale,
            )}
          />
          <Feature
            Icon={RssIcon}
            title={t("RSS for public lists", locale)}
            body={t(
              "Every public list has an RSS feed, so friends can follow what you're reading from their favorite reader.",
              locale,
            )}
          />
          <Feature
            Icon={KeyRoundIcon}
            title={t("API & Personal Access Token", locale)}
            body={t(
              "Automate adding pages from your own scripts, Shortcuts, or custom tools with a personal access token.",
              locale,
            )}
          />
          <Feature
            Icon={GiftIcon}
            title={t("Free and open", locale)}
            body={t("ato de yomu is free to use. No ads, no tracking pixels, no upsell.", locale)}
          />
        </div>
      </section>

      <section class="landing-section">
        <h2>{t("How to save a page", locale)}</h2>
        <p class="muted">{t("Use whichever method fits your device.", locale)}</p>
        <div class="feature-grid">
          <Feature
            Icon={GlobeIcon}
            title={t("iPhone / iPad", locale)}
            body={t(
              "Install as a PWA from Safari and use Web Share, or install the iOS Shortcut for one-tap saving from the share sheet.",
              locale,
            )}
          />
          <Feature
            Icon={GlobeIcon}
            title={t("Android", locale)}
            body={t("Install as a PWA from Chrome and share pages directly from the share menu.", locale)}
          />
          <Feature
            Icon={GlobeIcon}
            title={t("Desktop browser", locale)}
            body={t("Install the Chrome Extension to save the current tab with one click.", locale)}
          />
          <Feature
            Icon={GlobeIcon}
            title={t("Alfred / CLI", locale)}
            body={t("Use the Alfred Workflow or any script that can POST to the REST API.", locale)}
          />
        </div>
      </section>

      <section class="landing-section">
        <h2>{t("Frequently asked questions", locale)}</h2>
        <div class="faq-list">
          {faqs(locale).map((item) => (
            <Feature title={item.q} body={item.a} faq />
          ))}
        </div>
      </section>

      <section class="landing-section landing-cta">
        <h2>{t("Start reading smarter", locale)}</h2>
        <p class="muted">
          {t("Create a free account with your Google login and start saving pages in seconds.", locale)}
        </p>
        <GetStarted locale={locale} />
      </section>
    </div>
  );
};
