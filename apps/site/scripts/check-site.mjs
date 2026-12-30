import { existsSync, globSync, readFileSync } from "node:fs";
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

const readMetaContent = (html, attr, key) => {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (new RegExp(`(?:^|\\s)${attr}="${key}"`, "i").test(tag)) {
      return /(?:^|\s)content="([^"]*)"/i.exec(tag)?.[1]?.trim() ?? "";
    }
  }
  return "";
};

const readJsonLdGraphs = (html, label) => {
  const matches = [...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  assert(matches.length === 1, `${label}: expected 1 JSON-LD script, found ${matches.length}`);
  const parsed = JSON.parse(matches[0][1]);
  assert(Array.isArray(parsed?.["@graph"]), `${label}: JSON-LD missing @graph array`);
  return parsed["@graph"];
};

function checkSeoArtifacts(canonicalUrls, expectedDocUrls) {
  const ogPng = readFileSync(path.join(distDir, "og-image.png"));
  assert(ogPng.length > 24 && ogPng.subarray(1, 4).toString("ascii") === "PNG", "og-image.png invalid PNG");
  const [ogW, ogH] = [ogPng.readUInt32BE(16), ogPng.readUInt32BE(20)];
  assert(ogW === 1200 && ogH === 630, `og-image.png expected 1200x630, got ${ogW}x${ogH}`);

  const robots = readFileSync(path.join(distDir, "robots.txt"), "utf8");
  assert(robots.includes("Allow: /"), "robots.txt missing Allow: /");
  assert(robots.includes(`Sitemap: ${canonicalRoot}sitemap.xml`), "robots.txt missing sitemap URL");
  assert(!/Disallow:\s*\/demo/i.test(robots), "robots.txt must not disallow /demo/");

  const sitemap = readFileSync(path.join(distDir, "sitemap.xml"), "utf8");
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert(locs.length === 15, `sitemap.xml expected 15 <loc> entries, got ${locs.length}`);
  assert(locs.includes(canonicalRoot), "sitemap.xml missing root URL");
  assert(!locs.includes(`${canonicalRoot}docs/`), "sitemap.xml must not list bare /docs/ redirect");
  assert(
    !locs.some((u) => /\/(?:demo|docs\/design|docs\/architecture)(?:\/|$)/.test(u)),
    `bad sitemap entry: ${locs.join(", ")}`
  );
  assert(new Set(locs).size === locs.length, "sitemap.xml has duplicate URLs");

  const llms = readFileSync(path.join(distDir, "llms.txt"), "utf8");
  assert(llms.startsWith("# Estela\n"), "llms.txt must start with '# Estela'");
  for (const url of expectedDocUrls) {
    assert(llms.includes(`(${url})`), `llms.txt missing doc URL ${url}`);
  }

  const landingHtml = readFileSync(path.join(distDir, "index.html"), "utf8");
  assert(readMetaContent(landingHtml, "name", "robots") === "index, follow", "landing robots meta mismatch");
  const landingTypes = readJsonLdGraphs(landingHtml, "index.html").map((n) => n["@type"]);
  assert(
    landingTypes.includes("WebSite") && landingTypes.includes("SoftwareApplication"),
    `landing JSON-LD missing expected types: ${landingTypes.join(", ")}`
  );

  const docsIndexHtml = readFileSync(path.join(distDir, "docs/index.html"), "utf8");
  assert(
    readMetaContent(docsIndexHtml, "name", "robots") === "noindex, follow",
    "docs/index.html must carry noindex, follow"
  );

  const demoHtml = readFileSync(path.join(distDir, "demo/index.html"), "utf8");
  assert(readMetaContent(demoHtml, "name", "robots") === "noindex", "demo/index.html must carry noindex");

  assert(canonicalUrls.size === 15, `expected 15 canonical URLs, got ${canonicalUrls.size}`);
}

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
  const landingH1 = await p.ev(`document.querySelector('[data-lang="en"] h1')?.textContent?.trim() ?? ''`);
  assert(
    typeof landingH1 === "string" && landingH1.includes("Estela") && landingH1.includes("Local session inspector"),
    `unexpected landing h1: ${landingH1}`
  );
  const landingDesc = await p.ev(
    `document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ?? ''`
  );
  assert(typeof landingDesc === "string" && landingDesc.length > 0, "landing description is empty");
  await p.ok(
    `document.querySelector('meta[name="robots"]')?.getAttribute('content') === 'index, follow'`,
    "landing robots meta missing"
  );
  for (const staticPath of ["robots.txt", "sitemap.xml", "llms.txt", "og-image.png"]) {
    const status = await p.ev(`fetch(${J(`${base}${staticPath}`)}).then(r => r.status)`);
    assert(status === 200, `${staticPath} returned HTTP ${status}`);
  }

  await checkShowcaseVideo(p, base, media);
  await checkShowcaseVideoMobile(p);
  await p.w(`window.innerWidth === 1280`, "desktop viewport restored");

  // In-place language toggle persists on reload without changing URL path.
  await p.click('button[lang="zh-CN"]');
  const zhVis = `document.documentElement.lang === 'zh-CN' && document.querySelector('[data-lang="zh-CN"]')?.getAttribute('aria-hidden') === 'false' && getComputedStyle(document.querySelector('[data-lang="zh-CN"]')).display !== 'none'`;
  await p.w(zhVis, "zh-CN landing");
  const enHid = `document.querySelector('[data-lang="en"]')?.getAttribute('aria-hidden') === 'true' && getComputedStyle(document.querySelector('[data-lang="en"]')).display === 'none'`;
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
    `Boolean(document.querySelector('a[href="${base}docs/reference/mcp-tools/"]'))`,
    "reference/mcp-tools missing"
  );
  await p.ok(
    `Boolean(document.querySelector('a[href="${base}docs/reference/export-formats/"]'))`,
    "reference/export-formats missing"
  );

  // Direct open of every prerendered docs/**/index.html page asserts title, h1, description, social/SEO tags, and canonical slash.
  const docsHtml = globSync("docs/**/index.html", { cwd: distDir })
    .map((f) => f.replaceAll("\\", "/"))
    .sort();
  assert(docsHtml.length > 0, "no prerendered docs/**/index.html files found");
  const unexpectedDocs = docsHtml.filter(
    (f) => f !== "docs/index.html" && !/^docs\/(?:guide|reference)\/.*index\.html$/.test(f)
  );
  assert(unexpectedDocs.length === 0, `unexpected docs pages prerendered: ${unexpectedDocs.join(", ")}`);
  const expectedDocUrls = docsHtml
    .filter((f) => /^docs\/(?:guide|reference)\/.*index\.html$/.test(f))
    .map((f) => `${SITE_ORIGIN}${base}${f.slice(0, -"index.html".length)}`);
  const canonicalUrls = new Set([canonicalRoot, ...expectedDocUrls]);
  checkSeoArtifacts(canonicalUrls, expectedDocUrls);

  for (const file of docsHtml) {
    const rel = file.slice(0, -"index.html".length);
    const exp = `${base}${rel === "docs/" ? "docs/guide/" : rel}`;
    if (/^docs\/(?:guide|reference)\/.*index\.html$/.test(file)) {
      const staticHtml = readFileSync(path.join(distDir, file), "utf8");
      const staticDesc = readMetaContent(staticHtml, "name", "description");
      assert(staticDesc.length > 0, `empty prerendered description at ${file}`);
      assert(staticDesc !== landingDesc, `fallback landing description used at ${file}`);
      assert(readMetaContent(staticHtml, "name", "robots") === "index, follow", `bad robots meta at ${file}`);
      assert(
        readMetaContent(staticHtml, "property", "og:image") === `${canonicalRoot}og-image.png`,
        `bad og:image at ${file}`
      );
      assert(
        readMetaContent(staticHtml, "name", "twitter:card") === "summary_large_image",
        `bad twitter:card at ${file}`
      );
      const graph = readJsonLdGraphs(staticHtml, file);
      const article = graph.find((n) => n["@type"] === "TechArticle");
      const breadcrumb = graph.find((n) => n["@type"] === "BreadcrumbList");
      assert(Boolean(article && breadcrumb), `missing TechArticle or BreadcrumbList JSON-LD at ${file}`);
      for (const crumb of breadcrumb.itemListElement ?? []) {
        assert(canonicalUrls.has(crumb.item), `non-canonical breadcrumb URL at ${file}: ${crumb.item}`);
      }
    }
    await p.nav(rel);
    const readyJs = `document.readyState === 'complete' && location.pathname === ${J(exp)} && Boolean(document.querySelector('[data-docs] h1')?.textContent?.trim())`;
    await p.w(readyJs, `direct ${rel}`);
    const title = await p.ev(`document.title`);
    assert(
      typeof title === "string" && title.trim().length > 0 && title.endsWith(" · Estela"),
      `bad title at ${rel}: ${title}`
    );
    assert((await canon()) === `${SITE_ORIGIN}${exp}`, `bad canonical at ${rel}`);
    if (/^docs\/(?:guide|reference)\/.*index\.html$/.test(file)) {
      const desc = await p.ev(
        `document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ?? ''`
      );
      assert(typeof desc === "string" && desc.length > 0, `empty description at ${rel}`);
      assert(desc !== landingDesc, `fallback landing description used at ${rel}`);
    }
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

  // Cross-locale hash resolution in both directions.
  await p.nav("docs/guide/concepts/");
  await p.h1("概念", "leave privacy before zh-CN cross-locale hash");
  await p.nav("docs/guide/privacy/#the-session-index");
  await p.h1("隐私与脱敏", "zh-CN cross-locale hash H1");
  await p.inView("会话索引", "zh-CN cross-locale hash");

  await p.ev(`localStorage.setItem('estela-lang', 'en')`);
  await p.nav("docs/guide/concepts/");
  await p.h1("Concepts", "leave privacy before en cross-locale hash");
  await p.nav("docs/guide/privacy/#会话索引");
  await p.h1("Privacy and redaction", "en cross-locale hash H1");
  await p.inView("the-session-index", "en cross-locale hash");

  for (const lang of ["en", "zh-CN"]) {
    const status = await p.ev(`fetch(${J(`${base}api/search.${lang}.json`)}).then(r => r.status)`);
    assert(status === 200, `search.${lang}.json missing`);
  }
  const zhSearchRaw = readFileSync(path.join(distDir, "api/search.zh-CN.json"), "utf8");
  const zhReadingCount = zhSearchRaw.split("中文阅读版").length - 1;
  assert(zhReadingCount === 0, `search.zh-CN.json contains ${zhReadingCount} occurrences of 中文阅读版`);
  const zhDesignCount = zhSearchRaw.split("/docs/design").length - 1;
  assert(zhDesignCount === 0, `search.zh-CN.json contains ${zhDesignCount} /docs/design entries`);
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
