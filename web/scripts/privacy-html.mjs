// public/privacy.html from src/privacy.js: the privacy policy as a plain page in both languages, readable without
// JavaScript (Meta's reviewers and crawlers open it). Run after changing src/privacy.js:  node scripts/privacy-html.mjs
import fs from "node:fs";
import { TITLE, INTRO, SECTIONS, UPDATED } from "../src/privacy.js";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const half = (k) => `<div lang="${k === "zh" ? "zh-TW" : "en"}">
<h1>${esc(TITLE[k])}</h1>
<p class="d">${k === "zh" ? `更新日期 ${UPDATED}` : `Updated ${UPDATED}`}</p>
<p>${esc(INTRO[k])}</p>
${SECTIONS.map((s) => `<h2>${esc(s.h[k])}</h2>
${(s.p || []).map((x) => `<p>${esc(x[k])}</p>`).join("\n")}${s.li ? `<ul>
${s.li.map((x) => `<li>${x.b ? `<b>${esc(x.b[k])}</b> ` : ""}${esc(x[k])}</li>`).join("\n")}
</ul>` : ""}`).join("\n")}
</div>`;
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/media/favicon.svg" type="image/svg+xml">
<title>ShuttleCoach privacy policy · 隱私權政策</title>
<style>
:root { color-scheme: light dark; --bg: #fff; --ink: #14181b; --ink2: #3d464d; --rule: #d9dee2; --link: #0b57d0; }
@media (prefers-color-scheme: dark) { :root { --bg: #04070a; --ink: #eef1f2; --ink2: #b9c2c7; --rule: #26323a; --link: #f2e6c9; } }
body { margin: 0; background: var(--bg); color: var(--ink2); font: 16px/1.65 system-ui, -apple-system, "Segoe UI", "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif; }
main { max-width: 46em; margin: 0 auto; padding: 32px 16px 64px; }
h1 { color: var(--ink); font-size: 28px; line-height: 1.25; margin: 0 0 4px; }
h2 { color: var(--ink); font-size: 19px; margin: 28px 0 8px; }
b { color: var(--ink); }
ul { padding-left: 1.2em; }
li { margin: 6px 0; }
.d { margin: 0 0 16px; font-size: 14px; }
.sep { border: 0; border-top: 1px solid var(--rule); margin: 48px 0; }
nav { font-size: 14px; margin-bottom: 24px; }
a { color: var(--link); }
</style>
</head>
<body>
<main>
<nav><a href="#zh">中文</a> · <a href="#en">English</a> · <a href="/">ShuttleCoach</a></nav>
<section id="en">
${half("en")}
</section>
<hr class="sep">
<section id="zh">
${half("zh")}
</section>
</main>
</body>
</html>
`;
fs.writeFileSync(new URL("../public/privacy.html", import.meta.url), html);
console.log("public/privacy.html written", html.length, "bytes");
