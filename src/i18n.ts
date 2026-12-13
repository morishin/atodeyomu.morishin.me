// i18n: two locales, "ja" and "en" (the old app's "default").
//
// - Translations are the old src/lib/i18n/strings.ts (main) as is: a flat object keyed by the English
//   string, with the Japanese text as `ja`. `t(key, "en")` returns the key; a key without `ja`
//   falls back to the key (old `i18n()`).
// - Keys added in the rebuild are at the end of the object, marked "rebuild".
// - `{{name}}` placeholders are replaced by `vars` (the old code called .replace("{{username}}", ...)).

export type Locale = "ja" | "en";

// Old locale() (src/lib/i18n/locale.ts on main), in this order:
// 1. the path is /en or starts with /en/ -> en (English SEO page),
// 2. no Accept-Language header -> ja (Googlebot sends none; Japanese should be indexed),
// 3. the first comma-separated tag starts with "ja" -> ja (q values are ignored),
// 4. otherwise en.
export const detectLocale = (pathname: string, acceptLanguage: string | undefined | null): Locale => {
  if (pathname === "/en" || pathname.startsWith("/en/")) return "en";
  if (!acceptLanguage) return "ja";
  const [primary] = acceptLanguage.split(",");
  return primary?.startsWith("ja") ? "ja" : "en";
};

// <html lang>, og:locale
export const htmlLang = (locale: Locale) => (locale === "ja" ? "ja" : "en");
export const ogLocale = (locale: Locale) => (locale === "ja" ? "ja_JP" : "en_US");

const strings = {
  "ato de yomu": {
    ja: "あとで読む",
  },
  "Save web pages to read later, track your reading history, and share your lists—or keep them private.":
    {
      ja: "あとで読みたいウェブページを保存して未読管理したりリストを共有することができるリーディングリストアプリです。",
    },
  "Get Started": {
    ja: "はじめる",
  },
  "See Example": {
    ja: "例を見る",
  },
  Unread: {
    ja: "未読",
  },
  Read: {
    ja: "既読",
  },
  "Failed to add the page": {
    ja: "ページを追加できませんでした",
  },
  "Mark all as read": {
    ja: "すべて既読にする",
  },
  Home: {
    ja: "ホーム",
  },
  Login: {
    ja: "ログイン",
  },
  "Are you sure you want to mark all as read?": {
    ja: "すべて既読にしますか？",
  },
  "You can subscribe to the list as RSS feed.": {
    ja: "このリストをRSSフィードとして購読できます。",
  },
  "Load More": {
    ja: "さらに読み込む",
  },
  "Marked as unread": {
    ja: "未読にしました",
  },
  "Marked as read": {
    ja: "既読にしました",
  },
  "Added to your unread": {
    ja: "未読に追加しました",
  },
  "Mark as unread": {
    ja: "未読にする",
  },
  "Mark as read": {
    ja: "既読にする",
  },
  "Are you sure to delete this page?": {
    ja: "このページを削除しますか？",
  },
  "Add to your unread": {
    ja: "自分の未読に追加",
  },
  "Add to unread": {
    ja: "未読に追加",
  },
  Copy: {
    ja: "コピー",
  },
  Add: {
    ja: "追加",
  },
  "Username updated": {
    ja: "ユーザー名を更新しました",
  },
  "Profile picture updated": {
    ja: "プロフィール画像を更新しました",
  },
  "Edit Profile": {
    ja: "プロフィールを編集",
  },
  "Are you sure to update username?": {
    ja: "本当にユーザー名を変更しますか？",
  },
  Username: {
    ja: "ユーザー名",
  },
  "Save Username": {
    ja: "ユーザー名を保存",
  },
  Picture: {
    ja: "プロフィール画像",
  },
  "Save Picture": {
    ja: "プロフィール画像を保存",
  },
  "API Usage": {
    ja: "APIの使い方",
  },
  Logout: {
    ja: "ログアウト",
  },
  "{{username}}'s reads": {
    ja: "{{username}}の既読",
  },
  "{{username}}'s unreads": {
    ja: "{{username}}の未読",
  },
  "Cancel creating account": {
    ja: "アカウントの作成をやめる",
  },
  "This name is already taken.": {
    ja: "このユーザー名は既に使われています。",
  },
  Welcome: {
    ja: "初期設定",
  },
  "Choose your username": {
    ja: "ユーザー名を決める",
  },
  "Marked all as read": {
    ja: "すべて既読にしました",
  },
  "No pages have been added yet.": {
    ja: "まだページが追加されていません",
  },
  "All done!": {
    ja: "未読はありません",
  },
  Private: {
    ja: "非公開",
  },
  Public: {
    ja: "公開",
  },
  private: {
    ja: "非公開",
  },
  public: {
    ja: "公開",
  },
  "Change visibility": {
    ja: "公開設定を変更",
  },
  "This page is currently {{visibility}}.": {
    ja: "このページは現在「{{visibility}}」です。",
  },
  "Make {{visibility}}": {
    ja: "{{visibility}}にする",
  },
  Cancel: {
    ja: "キャンセル",
  },
  "You can also add pages to the list via API.": {
    ja: "APIを使ってページを追加することもできます。",
  },
  "Your Access Token": {
    ja: "アクセストークン",
  },
  "Are you sure you want to rotate the access token? This will invalidate the current access token.":
    {
      ja: "アクセストークンを再生成しますか？現在のアクセストークンは無効になります。",
    },
  "Add a page via cURL": {
    ja: "cURLでページを追加",
  },
  'Add "read": true to the body to add the page as already read (useful for Shortcuts that save pages you have already read).':
    {
      ja: "ボディに \"read\": true を加えると、既読としてページを追加できます（すでに読んだページを保存するショートカットなどに便利です）。",
    },
  "You can add a page from the share sheet by using iOS Shortcuts.": {
    ja: "iOSのショートカットを使ってページを追加することもできます。",
  },
  "Download the shortcut.": {
    ja: "ショートカットをダウンロード",
  },
  Download: {
    ja: "ダウンロード",
  },
  "Setup the shortcut": {
    ja: "ショートカットを設定",
  },
  "Available in the share sheet opened from Safari.": {
    ja: "Safariの共有シートから利用できます。",
  },
  "Add a page via Android share menu": {
    ja: "Androidの共有メニューからページを追加",
  },
  "You can add a page from the share menu.": {
    ja: "共有メニューからページを追加できます。",
  },
  "Add to Home screen. (Install it as PWA)": {
    ja: "ホーム画面に追加（PWAとしてインストール）",
  },
  "Available in the share menu from browser.": {
    ja: "ブラウザの共有メニューから利用できます。",
  },
  "Add a page via Chrome Extension": {
    ja: "Chrome拡張機能からページを追加",
  },
  "You can add a page by using a Chrome Extension.": {
    ja: "Chrome拡張機能を使ってページを追加できます。",
  },
  "Download the Chrome Extension.": {
    ja: "Chrome拡張機能をダウンロード",
  },
  "Setup the extension": {
    ja: "拡張機能を設定",
  },
  "Click the extension button on the page you want to add.": {
    ja: "追加したいページで拡張機能ボタンをクリックします。",
  },
  "Add a page via Alfred Workflow": {
    ja: "Alfred Workflow からページを追加",
  },
  "You can add a page by using Alfred Workflow.": {
    ja: "Alfred Workflow を使ってページを追加できます。",
  },
  "Download the Alfred Workflow.": {
    ja: "Alfred Workflow をダウンロード",
  },
  "Setup the workflow": {
    ja: "ワークフローを設定",
  },
  "Run the workflow with the URL you want to add.": {
    ja: "追加したいページのURLを入力してワークフローを実行します。",
  },
  "The read-it-later app that stays out of your way.": {
    ja: "あとで読みたい記事をためておき、自分のペースで消化できるリーディングリストアプリ。",
  },
  "Save web pages in one tap, track what you've read, and share your list—or keep it private.":
    {
      ja: "ワンタップでウェブページを保存。既読・未読を管理しながら、自分のリーディングリストを公開することも非公開にすることもできます。",
    },
  "Why ato de yomu?": {
    ja: "あとで読むの特徴",
  },
  "A simple, fast reading list app that respects your time.": {
    ja: "あとで読むだけのために作った、シンプルで速いリーディングリストです。",
  },
  "Unread / Read tracking": {
    ja: "未読・既読の管理",
  },
  "A clear inbox of unread pages and a searchable history of what you've finished. Mark all as read when you declare reading bankruptcy.":
    {
      ja: "未読タブでこれから読むものを、既読タブで読んだ履歴を一覧できます。未読が溜まり過ぎたら「すべて既読にする」でリセットも可能です。",
    },
  "Save from anywhere": {
    ja: "どこからでも保存",
  },
  "PWA share target, iOS Shortcuts, Chrome Extension, Alfred Workflow, or plain cURL — add pages the way that fits your workflow.":
    {
      ja: "PWA（ホーム画面に追加）、iOSショートカット、Chrome拡張、Alfred Workflow、そして cURL。あなたのワークフローに合わせてページを追加できます。",
    },
  "Public or private lists": {
    ja: "公開・非公開を選べる",
  },
  "Share your reading list as a public profile, or flip one switch to make everything private. Each page can also be set public or private individually.":
    {
      ja: "自分のリストを公開プロフィールとしてシェアすることも、スイッチ一つで全非公開にすることもできます。ページ単位の公開設定も可能。",
    },
  "RSS for public lists": {
    ja: "公開リストは RSS 対応",
  },
  "Every public list has an RSS feed, so friends can follow what you're reading from their favorite reader.":
    {
      ja: "公開リストには RSS フィードが自動で付いてきます。フォロワーは好きな RSS リーダーで購読できます。",
    },
  "API & Personal Access Token": {
    ja: "API とアクセストークン",
  },
  "Automate adding pages from your own scripts, Shortcuts, or custom tools with a personal access token.":
    {
      ja: "個人用アクセストークンで、スクリプトやショートカットから自由にページを追加できる API を提供しています。",
    },
  "Free and open": {
    ja: "無料で使える",
  },
  "ato de yomu is free to use. No ads, no tracking pixels, no upsell.": {
    ja: "あとで読むは無料で使えます。広告もトラッキングピクセルも、アップセルもありません。",
  },
  "How to save a page": {
    ja: "ページの保存方法",
  },
  "Use whichever method fits your device.": {
    ja: "デバイスに合った方法で保存できます。",
  },
  "iPhone / iPad": {
    ja: "iPhone / iPad",
  },
  "Install as a PWA from Safari and use Web Share, or install the iOS Shortcut for one-tap saving from the share sheet.":
    {
      ja: "Safari から PWA としてホーム画面に追加するか、iOS ショートカットを入れれば共有シートからワンタップで保存できます。",
    },
  "Android": {
    ja: "Android",
  },
  "Install as a PWA from Chrome and share pages directly from the share menu.":
    {
      ja: "Chrome から PWA をホーム画面に追加すれば、共有メニューから直接ページを保存できます。",
    },
  "Desktop browser": {
    ja: "デスクトップブラウザ",
  },
  "Install the Chrome Extension to save the current tab with one click.": {
    ja: "Chrome 拡張機能をインストールすれば、開いているタブをワンクリックで保存できます。",
  },
  "Alfred / CLI": {
    ja: "Alfred / CLI",
  },
  "Use the Alfred Workflow or any script that can POST to the REST API.": {
    ja: "Alfred Workflow や REST API を叩くスクリプトから保存できます。",
  },
  "Frequently asked questions": {
    ja: "よくある質問",
  },
  "What is ato de yomu?": {
    ja: "あとで読むとは？",
  },
  "ato de yomu is a read-later / reading list app for saving web pages you want to come back to. It tracks unread and read pages, supports public profiles with RSS, and offers an API — a simple alternative to apps like Readwise Reader, Pocket, and Instapaper.":
    {
      ja: "あとで読むは、あとで読みたいウェブページを保存しておけるリーディングリストアプリです。未読・既読の管理、RSS対応の公開プロフィール、APIを備えた、Readwise Reader や Pocket、Instapaper の代替として使えるシンプルな選択肢です。",
    },
  "Is it free?": {
    ja: "無料ですか？",
  },
  "Yes. ato de yomu is free to use for everyone.": {
    ja: "はい。あとで読むは誰でも無料で使えます。",
  },
  "Can I keep my reading list private?": {
    ja: "リーディングリストは非公開にできますか？",
  },
  "Yes. You can make your entire profile private, or control visibility per page.":
    {
      ja: "はい。プロフィール全体を非公開にすることも、ページごとに公開設定を変えることもできます。",
    },
  "Can I follow someone else's list?": {
    ja: "他の人のリストを購読できますか？",
  },
  "Every public list has an RSS feed at /<username>/rss. Subscribe from any RSS reader.":
    {
      ja: "公開リストには /<ユーザー名>/rss のRSSフィードがあります。好みのRSSリーダーで購読できます。",
    },
  "Does it have an API?": {
    ja: "APIはありますか？",
  },
  "Yes. Each user has a personal access token and can POST to /api/users/<username>/pages to add a page. This powers Shortcuts, Alfred, and the Chrome Extension. Add \"read\": true to add it as already read.":
    {
      ja: "はい。各ユーザーには個人用アクセストークンが発行され、/api/users/<ユーザー名>/pages へ POST することでページを追加できます。ショートカットや Alfred、Chrome 拡張機能もこのAPIを使っています。\"read\": true を指定すると、既読として追加できます。",
    },
  "How is it different from Readwise, Pocket, or Instapaper?": {
    ja: "Readwise や Pocket、Instapaperとの違いは？",
  },
  "ato de yomu focuses on one thing: a no-frills list of pages to read later, with public/private profiles and RSS built in. It doesn't highlight, summarize, or charge a subscription — it just keeps your list.":
    {
      ja: "あとで読むは「あとで読むページのリスト」という機能に絞っています。公開/非公開プロフィールとRSSを標準装備し、ハイライトや要約、サブスクリプション課金はありません。あくまでリストを管理するためのアプリです。",
    },
  "Start reading smarter": {
    ja: "今すぐはじめる",
  },
  "Create a free account with your Google login and start saving pages in seconds.":
    {
      ja: "Google ログインでアカウントを作成すれば、数秒でページを保存しはじめられます。",
    },
  // ---- rebuild: new keys ----
  "No file selected": {
    ja: "選択されていません",
  },
  "This name is not available.": {
    ja: "このユーザー名は使えません。",
  },
  // ---- rebuild: MCP usage section of the API dialog (src/account.tsx) ----
  "MCP (AI assistants)": {
    ja: "MCP（AI アシスタント）",
  },
  "MCP server URL": {
    ja: "MCP サーバーの URL",
  },
  "OAuth: an AI client that supports OAuth connects by adding this URL as a custom connector and signing in with Google. No token is needed.":
    {
      ja: "OAuth: OAuth に対応した AI クライアントは、この URL をカスタムコネクタとして追加し、Google でログインすると接続できます。トークンは不要です。",
    },
  "Header: for an AI client that does not support OAuth, send the same personal access token as the API in this request header. Rotating the token above also disables the old token for MCP.":
    {
      ja: "ヘッダー: OAuth に対応していない AI クライアントは、API と同じパーソナルアクセストークンを、次のリクエストヘッダーで送ります。上のトークンを再生成すると、MCP でも古いトークンは使えなくなります。",
    },
  Tools: {
    ja: "ツール",
  },
  "add_page: add a page (url, read: optional, default unread)": {
    ja: "add_page: ページを追加（url、read は省略可、既定は未読）",
  },
  "list_pages: list pages (tab: unread or read, limit, cursor)": {
    ja: "list_pages: ページ一覧（tab は unread か read、limit、cursor）",
  },
  "mark_read: mark a page as read or unread (pageId, read)": {
    ja: "mark_read: ページを既読・未読にする（pageId、read）",
  },
  // ---- rebuild: MCP scopes (shown on the OAuth consent page, src/oauth.tsx) ----
  "Read (list pages)": {
    ja: "読み取り（ページ一覧）",
  },
  "Write (add pages, mark read)": {
    ja: "書き込み（ページ追加・既読化）",
  },
  // ---- rebuild: OAuth login / consent pages for MCP clients (src/oauth.tsx) ----
  "Connect an app": {
    ja: "アプリを接続",
  },
  "Sign in with Google to connect an app to your list.": {
    ja: "Google でログインして、アプリをあなたのリストに接続します。",
  },
  "Sign in with Google": {
    ja: "Google でログイン",
  },
  "Allow access?": {
    ja: "アクセスを許可しますか？",
  },
  "{{client}} is requesting access to your list.": {
    ja: "{{client}} があなたのリストへのアクセスを求めています。",
  },
  "This name was provided by the app itself and is not verified.": {
    ja: "この名前はアプリ自身が申告したもので、確認されていません。",
  },
  "App address: {{host}}": {
    ja: "アプリのアドレス: {{host}}",
  },
  "After you choose, you will be sent to {{host}}.": {
    ja: "選択後、{{host}} に移動します。",
  },
  "It will be able to:": {
    ja: "許可される内容:",
  },
  "Stay connected without signing in again": {
    ja: "再ログインなしで接続を維持",
  },
  Allow: {
    ja: "許可する",
  },
  Deny: {
    ja: "拒否する",
  },
  "This authorization request is invalid or has expired. Please start again from the app.": {
    ja: "この認可リクエストは無効か、期限切れです。アプリからやり直してください。",
  },
  "Could not complete the authorization. Please start again from the app.": {
    ja: "認可を完了できませんでした。アプリからやり直してください。",
  },
} satisfies Record<string, { ja?: string }>;

export type StringKey = keyof typeof strings;

export const t = (key: StringKey, locale: Locale, vars?: Record<string, string>): string => {
  const entry: { ja?: string } = strings[key];
  let text = locale === "ja" ? (entry.ja ?? key) : key;
  if (vars) for (const [name, value] of Object.entries(vars)) text = text.split(`{{${name}}}`).join(value);
  return text;
};

// Dates on list items: Asia/Tokyo, ja "2026/12/13", en "Dec 13, 2026".
export const formatDate = (date: Date, locale: Locale): string =>
  new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "en-US", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: locale === "ja" ? "2-digit" : "short",
    day: locale === "ja" ? "2-digit" : "numeric",
  }).format(date);
