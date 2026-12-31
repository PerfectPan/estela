import { assert, enablePageTracking, pageOps, sleep } from "./check-site-cdp.mjs";

async function withIsolated(ctx, prefix, lang, run, disableCache = false) {
  const page = await ctx.chrome.openIsolatedPage();
  try {
    await enablePageTracking(page.cdp, {
      prefix,
      errors: ctx.errors,
      badResponses: ctx.badResponses,
      onResponse: (r, bad, tag) => {
        if (r.status >= 400 && !r.url.includes("/favicon.ico")) {
          bad.push(`${tag}${r.status} ${r.url}`);
        }
      }
    });
    if (disableCache) {
      await page.cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    }
    const p = pageOps(page.cdp, ctx.origin, ctx.base);
    await p.onNewDoc(`localStorage.setItem('estela-lang', ${JSON.stringify(lang)});`);
    return await run(p);
  } finally {
    await page.close();
  }
}

const reduceMotion = (cdp) =>
  cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });

async function checkZhSidebarNoBlank(run, withDelay, base) {
  const sequence = [
    ["docs/guide/supported-agents/", "支持的代理"],
    ["docs/guide/workspace/", "工作区"],
    ["docs/guide/getting-started/", "入门"],
    ["docs/guide/troubleshooting/", "故障排查"]
  ];
  await withDelay(150, 150, () =>
    run(
      "zh-sidebar-no-blank",
      "zh-CN",
      async (p) => {
        await p.nav("docs/guide/mcp/");
        await p.h1("MCP 工具", "zh sidebar initial mcp", { ready: true });
        await p.ev(`(() => {
          const initial = document.getElementById('nd-page');
          const baseLeft = initial ? initial.getBoundingClientRect().left : null;
          window.__navProbe = { baseLeft, blankCount: 0, maxShift: 0, stopped: false };
          const sample = () => {
            const el = document.getElementById('nd-page');
            if (!el) {
              window.__navProbe.blankCount += 1;
              return;
            }
            if (baseLeft !== null) {
              const shift = Math.abs(el.getBoundingClientRect().left - baseLeft);
              if (shift > window.__navProbe.maxShift) {
                window.__navProbe.maxShift = shift;
              }
            }
          };
          const obs = new MutationObserver(sample);
          obs.observe(document.body, { subtree: true, childList: true });
          const tick = () => {
            if (window.__navProbe.stopped) {
              obs.disconnect();
              return;
            }
            sample();
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        })()`);
        for (const [rel, heading] of sequence) {
          await p.click(`#nd-sidebar a[href="${base}${rel}"]`);
          await p.h1(heading, `zh sidebar -> ${rel}`, { path: `${base}${rel}`, timeoutMs: 5_000 });
          await sleep(120);
        }
        const probe = await p.ev(`(() => { window.__navProbe.stopped = true; return window.__navProbe; })()`);
        assert(probe.blankCount === 0, `zh sidebar navigation dropped #nd-page (${probe.blankCount} sample(s))`);
        assert(probe.maxShift <= 1, `zh sidebar navigation shifted #nd-page horizontally by ${probe.maxShift}px`);
      },
      true
    )
  );
}

export async function runColdChecks(ctx) {
  const { base, setJsDelayMs } = ctx;
  const run = (prefix, lang, fn, noCache = false) => withIsolated(ctx, prefix, lang, fn, noCache);
  const withDelay = async (max, min, fn) => {
    setJsDelayMs(max, min);
    try {
      await fn();
    } finally {
      setJsDelayMs(0);
    }
  };
  const noPend = { notPending: false };

  // 1. Chinese SPA forward, back, and landing -> docs never stay pending.
  await run("zh-nav", "zh-CN", async (p) => {
    const okZh = async (rel, title, label) => {
      await p.h1(title, label, { path: `${base}${rel}`, timeoutMs: 3_000 });
      await sleep(150);
      await p.ok(
        `!document.documentElement.classList.contains('estela-docs-pending')`,
        `${label}: estela-docs-pending reappeared`
      );
    };
    await p.nav("docs/guide/privacy/");
    await okZh("docs/guide/privacy/", "隐私与脱敏", "zh privacy load");
    await sleep(900);
    const savedY = await p.scrollToY(1500, "scroll privacy before nav");
    await sleep(400);
    await p.click(`#nd-sidebar a[href="${base}docs/guide/concepts/"]`);
    await okZh("docs/guide/concepts/", "概念", "zh privacy -> concepts");
    await p.ev(`history.back()`);
    await okZh("docs/guide/privacy/", "隐私与脱敏", "zh back -> privacy");
    await p.w(`Math.abs(window.scrollY - ${savedY}) < 80`, "zh back scroll restore", 2_000);
    await p.ev(`history.forward()`);
    await okZh("docs/guide/concepts/", "概念", "zh forward -> concepts");
    await p.nav("");
    await p.w(`document.readyState === 'complete' && document.documentElement.lang === 'zh-CN'`, "zh landing");
    await p.click(`header a[href="${base}docs/guide/"]`);
    await okZh("docs/guide/", "用户指南", "zh landing -> docs");
  });

  // 2. Chinese reload keeps scrollY and never removes #nd-page under reduced motion.
  await run("zh-reload-rm", "zh-CN", async (p) => {
    await reduceMotion(p.cdp);
    await p.nav("docs/guide/privacy/");
    await p.h1("隐私与脱敏", "zh reload initial");
    const beforeY = await p.scrollToY(1500, "zh reload scroll");
    await sleep(400);
    await p.onNewDoc(
      `window.__ndPageRemoved = 0; new MutationObserver(rs => { for (const r of rs) for (const n of r.removedNodes) if (n.nodeType === 1 && (n.id === 'nd-page' || n.querySelector?.('#nd-page'))) window.__ndPageRemoved += 1; }).observe(document, { subtree: true, childList: true });`
    );
    await p.cdp.send("Page.reload");
    await p.h1("隐私与脱敏", "zh reload settle", { ready: true });
    await sleep(600);
    const removed = await p.ev(`window.__ndPageRemoved`);
    assert(removed === 0, `zh reload deleted prerendered #nd-page (${removed} time(s))`);
    await p.near(beforeY, 80, `zh reload jumped scroll from ${beforeY}`);
  });

  // 3. Chinese hash URL lands on heading under throttled network.
  await run(
    "zh-anchor-throttled",
    "zh-CN",
    async (p) => {
      await reduceMotion(p.cdp);
      const bps = (1600 * 1024) / 8;
      const net = { offline: false, latency: 900, downloadThroughput: bps, uploadThroughput: bps };
      await p.cdp.send("Network.emulateNetworkConditions", net);
      await p.nav("docs/guide/privacy/#会话索引");
      await p.h1("隐私与脱敏", "zh throttled anchor H1", { timeoutMs: 30_000 });
      await p.inView("会话索引", "zh throttled anchor");
    },
    true
  );

  // 4. Cold Chinese load under 1.5 s JS delay never exposes an empty article.
  const blankJs = `window.__blankSample = null; const check = () => { if (document.querySelector('[data-docs]') && !document.documentElement.classList.contains('estela-docs-pending') && !document.getElementById('nd-page') && !window.__blankSample) window.__blankSample = { height: document.documentElement.scrollHeight }; }; new MutationObserver(check).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] }); const tick = () => { check(); requestAnimationFrame(tick); }; requestAnimationFrame(tick);`;
  await withDelay(1500, 1500, () =>
    run(
      "zh-delayed-js",
      "zh-CN",
      async (p) => {
        await p.onNewDoc(blankJs);
        await p.nav("docs/guide/privacy/");
        await p.h1("隐私与脱敏", "zh delayed JS H1");
        const blank = await p.ev(`window.__blankSample`);
        assert(blank === null, `zh delayed JS exposed empty article: ${JSON.stringify(blank)}`);
      },
      true
    )
  );

  // 5. English -> scroll -> navigate -> switch to zh-CN -> back restores scroll.
  await run("zh-n3-back", "en", async (p) => {
    await reduceMotion(p.cdp);
    await p.nav("docs/guide/privacy/");
    await p.h1("Privacy and redaction", "N3 initial", { ready: true, notPending: false });
    await sleep(300);
    const savedY = await p.scrollToY(1500, "N3 scroll");
    await sleep(400);
    await p.click(`#nd-sidebar a[href="${base}docs/guide/concepts/"]`);
    await p.h1("Concepts", "N3 en concepts", noPend);
    await sleep(300);
    await p.click('button[lang="zh-CN"]');
    await p.h1("概念", "N3 zh concepts", noPend);
    await sleep(300);
    await p.ev(`history.back()`);
    await p.h1("隐私与脱敏", "N3 back privacy", { path: `${base}docs/guide/privacy/` });
    await p.w(`Math.abs(window.scrollY - ${savedY}) < 80`, "N3 back scroll restore", 2_000);
  });

  // 6. `.../index.html` normalizes before hydration and preserves search/hash.
  await run("index-html-url", "en", async (p) => {
    await p.nav("docs/guide/privacy/index.html?view=1#the-session-index");
    const okJs = `location.pathname === ${JSON.stringify(`${base}docs/guide/privacy/`)} && location.search === '?view=1' && location.hash === '#the-session-index' && document.querySelector('[data-docs] h1')?.textContent?.trim() === 'Privacy and redaction'`;
    await p.w(okJs, "index.html normalization", 5_000);
    await p.inView("the-session-index", "index.html hash");
  });

  // 7. Scroll-away holds across language switches with 1.2 s delayed scripts.
  await withDelay(1200, 1200, () =>
    run(
      "delayed-js-scroll-away",
      "en",
      async (p) => {
        const flip = async (y, zh, en, label) => {
          await p.click('button[lang="zh-CN"]');
          await p.h1(zh, `${label} zh`, noPend);
          await p.click('button[lang="en"]');
          await p.h1(en, `${label} en`, noPend);
          await sleep(100);
          await p.near(y, 40, `${label}: language switch moved scroll from ${y}`);
        };
        await p.nav("docs/reference/export-formats/#atif");
        await p.hydrated("docs/reference/export-formats/", "atif", "delayed export-formats");
        await p.inView("atif", "delayed #atif");
        const y1 = await p.scrollAway(2300, "delayed scroll export-formats");
        await flip(y1, "导出格式", "Export formats", "delayed export-formats");
        await p.nav("docs/guide/privacy/");
        await p.hydrated("docs/guide/privacy/", "what-a-report-still-contains", "delayed privacy");
        await p.click('a[href="#what-a-report-still-contains"]');
        await p.w(`location.hash === '#what-a-report-still-contains' && window.scrollY > 300`, "delayed TOC");
        await p.inView("what-a-report-still-contains", "delayed TOC");
        const y2 = await p.scrollAway(300, "delayed scroll TOC");
        await flip(y2, "隐私与脱敏", "Privacy and redaction", "delayed TOC");
      },
      true
    )
  );

  // 8. Chinese sidebar clicks never flash blank or shift horizontally under JS latency.
  await checkZhSidebarNoBlank(run, withDelay, base);

  // 9. Repeated isolated cold loads settle cleanly on the active locale.
  const runs = [
    ...Array.from({ length: 10 }, () => ["zh-CN", "docs/guide/getting-started/", "入门"]),
    ...Array.from({ length: 10 }, () => ["en", "docs/guide/privacy/", "Privacy and redaction"])
  ];
  await withDelay(25, 0, async () => {
    for (let i = 0; i < runs.length; i++) {
      const [lang, docPath, h1] = runs[i];
      const check = async (p) => {
        await p.nav(docPath);
        await p.h1(h1, `cold load ${i + 1}/${runs.length} (${lang})`, { ready: true, timeoutMs: 5_000 });
        await sleep(200);
      };
      await run(`cold[${i}:${lang}]`, lang, check, true);
    }
  });
}
