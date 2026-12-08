import { useEffect, useState } from "react";
import { loadProviders, oauthStart } from "../account.js";
import { useLang, pick } from "../i18n.js";

// "Continue with Facebook" and Instagram, shown only when the station has set them up (agent/src/oauth.js).
// Facebook's button follows Meta's brand guidelines: Facebook blue, the white "f" logo, "Continue with Facebook".
// Instagram's sign-in works only for professional (creator or business) accounts, so the button says so.
export const FbLogo = ({ size = 20 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
    <path fill="currentColor" d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z" />
  </svg>
);
export const IgGlyph = ({ size = 20 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
    <defs><radialGradient id="ig-g" cx="30%" cy="107%" r="150%"><stop offset="0" stopColor="#fdf497" /><stop offset=".05" stopColor="#fdf497" /><stop offset=".45" stopColor="#fd5949" /><stop offset=".6" stopColor="#d6249f" /><stop offset=".9" stopColor="#285AEB" /></radialGradient></defs>
    <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="url(#ig-g)" />
    <rect x="5.5" y="5.5" width="13" height="13" rx="4" fill="none" stroke="#fff" strokeWidth="1.8" />
    <circle cx="12" cy="12" r="3.2" fill="none" stroke="#fff" strokeWidth="1.8" />
    <circle cx="16.3" cy="7.7" r="1" fill="#fff" />
  </svg>
);
export const PROVIDER_NAME = { facebook: "Facebook", instagram: "Instagram" };

export function useProviders() {
  const [pv, setPv] = useState(null);
  useEffect(() => { let on = true; loadProviders().then((x) => on && setPv(x)); return () => { on = false; }; }, []);
  return pv;
}

// next: the page to come back to; divider: a line above the buttons ("or"), shown only when there are buttons
export default function SocialLogin({ next = "#/", divider = null }) {
  const l = useLang(), t = (o) => pick(o, l), pv = useProviders();
  if (!pv || (!pv.facebook && !pv.instagram)) return null;
  return (
    <div className="social">
      {divider && <p className="start-or"><span>{t(divider)}</span></p>}
      {pv.facebook && <a className="social-btn fb" href={oauthStart("facebook", next)}><FbLogo /><span>{t({ en: "Continue with Facebook", zh: "使用 Facebook 繼續" })}</span></a>}
      {pv.instagram && <a className="social-btn ig" href={oauthStart("instagram", next)}><IgGlyph /><span>{t({ en: "Instagram (creator or business accounts)", zh: "Instagram（創作者／商業帳號）" })}</span></a>}
    </div>
  );
}

// why a Facebook or Instagram sign-in came back without signing in (?oauth_error= on #/account)
export const OAUTH_ERRORS = {
  expired: { en: "The sign-in took too long or was started in another browser. Please try again.", zh: "登入花太久，或是在另一個瀏覽器開始的。請再試一次。" },
  cancelled: { en: "Sign-in was cancelled. Nothing was changed.", zh: "已取消登入，沒有任何變更。" },
  failed: { en: "Facebook or Instagram did not confirm who you are. Please try again.", zh: "Facebook 或 Instagram 沒有確認你的身分。請再試一次。" },
  taken: { en: "That Facebook or Instagram account is already linked to another ShuttleCoach account.", zh: "這個 Facebook 或 Instagram 帳號已經連結到另一個 ShuttleCoach 帳號。" },
};
