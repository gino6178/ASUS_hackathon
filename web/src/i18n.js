// Interface language for the account area, the demo gallery, the tour and the How to use page: English or
// Traditional Chinese (Taiwan). Kept in this browser and, when signed in, on the account. Strings are written
// inline as { en, zh } pairs next to where they are used.
import { useSyncExternalStore } from "react";

const KEY = "sc.lang";
export const LANGS = [["en", "English"], ["zh-TW", "繁體中文"]];
let lang = (() => {
  try { const v = localStorage.getItem(KEY); if (v) return v; } catch { /* storage blocked */ }
  return /^zh/i.test(navigator.language || "") ? "zh-TW" : "en";
})();
const subs = new Set();

export function setLang(l) {
  if (!LANGS.some(([k]) => k === l) || l === lang) return;
  lang = l;
  try { localStorage.setItem(KEY, l); } catch { /* private mode: this session only */ }
  subs.forEach((f) => f());
}
export const getLang = () => lang;
export const useLang = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => lang);
// pick the string for the current language from { en, zh } (plain strings pass through)
export const pick = (o, l = lang) => (o == null || typeof o !== "object" ? o : l === "zh-TW" ? o.zh ?? o.en : o.en);
export function useT() { const l = useLang(); return (o) => pick(o, l); }
