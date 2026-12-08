// UI strings for the pages: written in English where they are used, tr("English text") returns the Traditional
// Chinese from the dictionaries in i18n/zh-*.js when the interface is in Chinese. {name} placeholders are filled
// from vars: tr("{n} rallies", { n: 12 }). The app re-renders the page when the language changes (App.jsx keys the
// page on it), so tr() reads the current language; components outside the page use useTr().
// Not for modules the gateway imports in Node (matchdata.js, data.js, match/analytics.js, coaches/analysis.js):
// their data stays English and is translated where it is shown (player/terms.js for badminton terms).
import { getLang, useLang } from "./i18n.js";

const dicts = import.meta.glob("./i18n/zh-*.js", { eager: true });
const ZH = Object.assign({}, ...Object.values(dicts).map((m) => m.default));
const missing = new Set();

export function tr(en, vars, l = getLang()) {
  let s = en;
  if (l === "zh-TW") {
    if (en in ZH) s = ZH[en];
    else if (import.meta.env?.DEV && !missing.has(en)) { missing.add(en); console.debug("[i18n] no zh for:", en); }
  }
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return s;
}
export const useTr = () => { const l = useLang(); return (en, vars) => tr(en, vars, l); };
export const isZh = (l = getLang()) => l === "zh-TW";
// for checks: every key the dictionaries know
export const zhKeys = () => Object.keys(ZH);
