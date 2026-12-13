import { Window } from "happy-dom";

type PageInfo = {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  favicon: string | null;
};

const PageInfo = {
  fetch: async (url: string) => {
    let nextUrl: string = url;
    let html: string | null = null;
    let cookies: string[] = [];
    const redirectLimit = 20;
    for (
      let redirectCount = 0;
      redirectCount < redirectLimit;
      redirectCount++
    ) {
      const res = await fetch(nextUrl, {
        headers: {
          Accept: "text/html",
          "Accept-Language": "ja,en;q=0.8",
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Cookie: cookies.join("; "),
        },
        redirect: "manual", // To follow redirects with cookies
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          break;
        }
        nextUrl = new URL(location, nextUrl).href;
        cookies = res.headers.getSetCookie();
      } else {
        html = await res.text();
        break;
      }
    }
    if (!html) {
      throw new Error("Failed to fetch HTML");
    }

    const finalUrl = nextUrl;

    const happyDOMWindow = new Window({
      url: finalUrl,
      settings: {
        disableComputedStyleRendering: true,
        disableCSSFileLoading: true,
        disableJavaScriptEvaluation: true,
        disableJavaScriptFileLoading: true,
      },
    });
    happyDOMWindow.document.write(html);

    const getMetaContent = (key: string, value: string): string | null =>
      happyDOMWindow.document.head
        .querySelector(`meta[${key}="${value}"]`)
        ?.getAttribute("content") ?? null;

    const title =
      happyDOMWindow.document.head.querySelector("title")?.textContent ??
      getMetaContent("property", "og:title");
    const description =
      getMetaContent("name", "description") ??
      getMetaContent("property", "og:description");

    const absoluteIconImageUrl = (
      baseUrl: string,
      targetUrl: string | null | undefined,
    ) => {
      if (!targetUrl) return null;
      return new URL(targetUrl, baseUrl).href;
    };

    const image = absoluteIconImageUrl(
      finalUrl,
      getMetaContent("property", "og:image"),
    );

    const iconHref = Array.from(
      happyDOMWindow.document.querySelectorAll("link"),
    )
      .find(
        (link) =>
          link.getAttribute("href") &&
          // Skip inline data URIs; they are not worth storing.
          !link
            .getAttribute("href")
            ?.trim()
            .toLowerCase()
            .startsWith("data:") &&
          (link.getAttribute("rel") ?? "")
            .toLowerCase()
            .split(/\s+/)
            .includes("icon"),
      )
      ?.getAttribute("href");
    // Fall back to the browser default when the page declares no icon link.
    const favicon =
      absoluteIconImageUrl(finalUrl, iconHref) ??
      new URL("/favicon.ico", finalUrl).href;

    await happyDOMWindow.happyDOM.close();

    return {
      url: finalUrl,
      title,
      description,
      image,
      favicon,
    };
  },
};

export { PageInfo };
