import { existsSync, globSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  assert,
  createCdp,
  enablePageTracking,
  launchChrome,
  pageOps,
  sleep,
  startStaticServer
} from "./check-site-cdp.mjs";
import { runColdChecks } from "./check-site-cold.mjs";
import { checkShowcaseVideo, checkShowcaseVideoMobile } from "./check-site-video.mjs";

const distDir = path.join(fileURLToPath(new URL("..", import.meta.url)), "dist/client");
const SITE_ORIGIN = "https://estela.run";
const trimmed = (process.env.ESTELA_SITE_BASE ?? "/").replace(/^\/+|\/+$/g, "");
const base = trimmed === "" ? "/" : `/${trimmed}/`;
const canonicalRoot = `${SITE_ORIGIN}${base}`;
const J = JSON.stringify;

assert(existsSync(path.join(distDir, "index.html")), "dist/client/index.html missing; run build first");
const { server, origin, requested, outOfBase, setJsDelayMs } = await startStaticServer(distDir, base);
let chrome;
const [errors, badResponses, media] = [[], [], []];

try {
  chrome = await launchChrome();
  const cdp = createCdp(chrome.ws);
  const p = pageOps(cdp, origin, base);
  await enablePageTracking(cdp, {
    errors,
    badResponses,
    onResponse: (r, bad) => {
      if (!r.url.startsWith(origin)) {
        return;
      }
      if (r.status >= 400) {
        bad.push(`${r.status} ${r.url}`);
      }
      if (r.url.startsWith(`${origin}${base}media/`)) {
        media.push(r);
      }
    }
  });

  await p.nav("");
  const landExpr = `document.readyState === 'complete' && Boolean(document.querySelector('[data-lang="en"] h1')?.textContent)`;
  await p.w(landExpr, "landing");
  await p.ok(`document.title.trim().length > 0`, "landing title is empty");

  await checkShowcaseVideo(p, base, media);
  await checkShowcaseVideoMobile(p);
  await p.w(`window.innerWidth === 1280`, "desktop viewport restored");

  // In-place language toggle persists on reload without changing URL path.
  await p.click('button[lang="zh-CN"]');
  const zhVis = `document.documentElement.lang === 'zh-CN' && document.querySelector('[data-lang="zh-CN"]')?.getAttribute('aria-hidden') === 'false' && getComputedStyle(document.querySelector('[data-lang="zh-CN"]')).visibility === 'visible'`;
  await p.w(zhVis, "zh-CN landing");
  const enHid = `document.querySelector('[data-lang="en"]')?.getAttribute('aria-hidden') === 'true' && getComputedStyle(document.querySelector('[data-lang="en"]')).visibility === 'hidden'`;
  await p.ok(enHid, "en landing stayed visible");
  assert((await p.ev(`location.pathname`)) === base, "language switch altered landing URL path");
  await cdp.send("Page.reload");
  await p.w(`document.readyState === 'complete' && document.documentElement.lang === 'zh-CN'`, "persisted zh-CN");
  await p.click('button[lang="en"]');
  const enVis = `document.documentElement.lang === 'en' && document.querySelector('[data-lang="en"]')?.getAttribute('aria-hidden') === 'false'`;
  await p.w(enVis, "back to en");

  // Landing -> Docs navigation, active state, canonical, cross-page anchor, and sidebar links.
  const waitDoc = (rel, label) =>
    p.w(
      `location.pathname === ${J(`${base}${rel}`)} && Boolean(document.querySelector('[data-docs] h1')?.textContent)`,
      label
    );
  await p.click(`header a[href="${base}docs/guide/"]`);
  await waitDoc("docs/guide/", "/docs/guide/");
  await p.ok(
    `document.querySelector('a[href="${base}docs/guide/"]')?.getAttribute('data-active') === 'true'`,
    "User Guide not active"
  );
  const canon = () => p.ev(`document.querySelector('link[rel="canonical"]')?.getAttribute('href')`);
  assert((await canon()) === `${canonicalRoot}docs/guide/`, "bad /docs/guide/ canonical");

  await p.click(`a[href="${base}docs/guide/getting-started/"]`);
  await p.w(
    `Boolean(document.querySelector('[data-docs] a[href$="privacy/#the-session-index"]'))`,
    "getting-started anchor"
  );
  await p.click(`[data-docs] a[href="${base}docs/guide/privacy/#the-session-index"]`);
  await p.w(
    `location.pathname === ${J(`${base}docs/guide/privacy/`)} && location.hash === '#the-session-index'`,
    "privacy anchor nav"
  );
  await p.inView("the-session-index", "cross-page English");

  await p.click(`a[href="${base}docs/reference/public-interface/"]`);
  await waitDoc("docs/reference/public-interface/", "public-interface");
  await p.ok(
    `Boolean(document.querySelector('a[href="${base}docs/architecture/overview/"]'))`,
    "architecture/overview missing"
  );

  // Direct open of every prerendered docs/**/index.html page asserts title, h1, and canonical slash.
  const docsHtml = globSync("docs/**/index.html", { cwd: distDir })
    .map((f) => f.replaceAll("\\", "/"))
    .sort();
  assert(docsHtml.length > 0, "no prerendered docs/**/index.html files found");
  for (const file of docsHtml) {
    const rel = file.slice(0, -"index.html".length);
    const exp = `${base}${rel === "docs/" ? "docs/guide/" : rel}`;
    await p.nav(rel);
    const readyJs = `document.readyState === 'complete' && location.pathname === ${J(exp)} && Boolean(document.querySelector('[data-docs] h1')?.textContent?.trim())`;
    await p.w(readyJs, `direct ${rel}`);
    const title = await p.ev(`document.title`);
    assert(
      typeof title === "string" && title.trim().length > 0 && title.endsWith(" · Estela"),
      `bad title at ${rel}: ${title}`
    );
    assert((await canon()) === `${SITE_ORIGIN}${exp}`, `bad canonical at ${rel}`);
  }

  // Hash URLs and TOC anchors preserve scrollY across language switches and reloads.
  const noPend = { notPending: false };
  await p.nav("docs/guide/privacy/#the-session-index");
  await p.hydrated("docs/guide/privacy/", "the-session-index", "direct English privacy");
  await p.inView("the-session-index", "direct English");
  const privacyY = await p.scrollAway(2300, "scroll away on privacy");
  await p.click('button[lang="zh-CN"]');
  await p.h1("隐私与脱敏", "privacy zh-CN H1", noPend);
  await sleep(100);
  await p.near(privacyY, 40, "zh-CN switch jumped scroll");
  await p.click('button[lang="en"]');
  await p.h1("Privacy and redaction", "privacy en H1", noPend);
  await sleep(100);
  await p.near(privacyY, 40, "en switch jumped scroll");
  await cdp.send("Page.reload");
  await p.h1("Privacy and redaction", "privacy reload", { ready: true, notPending: false });
  await sleep(150);
  await p.near(privacyY, 80, "reload on hash URL jumped scroll");

  await p.nav("docs/reference/export-formats/#atif");
  await p.hydrated("docs/reference/export-formats/", "atif", "direct export-formats");
  await p.inView("atif", "direct English #atif");
  const atifY = await p.scrollAway(2300, "scroll away export-formats");
  await p.click('button[lang="zh-CN"]');
  await p.h1("导出格式", "export-formats zh-CN H1", noPend);
  await sleep(100);
  await p.near(atifY, 40, "shared-id switch jumped scroll");

  await p.ev(`localStorage.setItem('estela-lang', 'en')`);
  await p.nav("docs/guide/privacy/");
  await p.hydrated("docs/guide/privacy/", "what-a-report-still-contains", "privacy TOC");
  await p.click('a[href="#what-a-report-still-contains"]');
  await p.w(`location.hash === '#what-a-report-still-contains' && window.scrollY > 300`, "TOC scroll");
  await p.inView("what-a-report-still-contains", "TOC scroll");
  const tocY = await p.scrollAway(300, "scroll after TOC");
  await p.click('button[lang="zh-CN"]');
  await p.h1("隐私与脱敏", "privacy zh-CN after TOC", noPend);
  await p.click('button[lang="en"]');
  await p.h1("Privacy and redaction", "privacy en after TOC", noPend);
  await sleep(100);
  await p.near(tocY, 40, "TOC language switch jumped scroll");

  // Direct Chinese docs, hashes, design fallback image, static search indexes, and demo report.
  await p.ev(`localStorage.setItem('estela-lang', 'zh-CN')`);
  await p.nav("docs/guide/concepts/");
  await p.h1("概念", "Chinese concepts H1");
  await p.nav("docs/reference/export-formats/#atif");
  await p.h1("导出格式", "direct Chinese export-formats H1");
  await p.inView("atif", "direct Chinese #atif");
  await p.nav("docs/guide/getting-started/");
  await p.h1("入门", "Chinese getting-started H1");
  await p.ev(
    `[...document.querySelectorAll('[data-docs] a')].find(a => decodeURIComponent(a.getAttribute('href') ?? '').endsWith('privacy/#会话索引'))?.click()`
  );
  await p.h1("隐私与脱敏", "Chinese cross-page privacy", { path: `${base}docs/guide/privacy/`, notPending: false });
  await p.inView("会话索引", "cross-page Chinese");
  await p.nav("docs/guide/privacy/#会话索引");
  await p.h1("隐私与脱敏", "direct Chinese privacy");
  await p.inView("会话索引", "direct Chinese");

  await p.click(`a[href="${base}docs/design/"]`);
  const designJs = `(() => { const imgs = [...document.querySelectorAll('[data-docs] img')]; return location.pathname === ${J(`${base}docs/design/`)} && imgs.length > 0 && imgs.every(i => i.complete && i.naturalWidth > 0) && document.body.textContent.includes('此页尚无中文译本'); })()`;
  await p.w(designJs, "design page image and fallback notice");
  for (const lang of ["en", "zh-CN"]) {
    const status = await p.ev(`fetch(${J(`${base}api/search.${lang}.json`)}).then(r => r.status)`);
    assert(status === 200, `search.${lang}.json missing`);
  }
  await p.nav("demo/");
  await p.w(`Boolean(document.querySelector('#report-trace'))`, "demo report trace script");

  await runColdChecks({ chrome, origin, base, errors, badResponses, setJsDelayMs });

  assert(outOfBase.length === 0, `requests left base path ${base}: ${outOfBase.join(", ")}`);
  assert(!requested.some((r) => /\/zh(?:\/|$)/.test(r)), `unexpected /zh request: ${requested.join(", ")}`);
  assert(badResponses.length === 0, `HTTP errors: ${badResponses.join(", ")}`);
  assert(errors.length === 0, `console/page errors:\n${errors.join("\n")}`);
  console.log(`check-site passed (${requested.length} static requests under ${base})`);
} finally {
  await chrome?.close();
  server.close();
}
