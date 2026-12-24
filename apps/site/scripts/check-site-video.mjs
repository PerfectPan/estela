import { assert } from "./check-site-cdp.mjs";

// The landing copy says 32 seconds at 1920 × 1080; a video of another length or size is a copy change too.
const [VIDEO, POSTER, SECONDS, W, H] = [
  "media/estela-showcase.mp4",
  "media/estela-showcase-poster.webp",
  32,
  1920,
  1080
];
const J = JSON.stringify;
const vid = (lang) => `document.querySelector('[data-lang="${lang}"] video')`;
const hdr = (res, name) => res.headers[Object.keys(res.headers).find((c) => c.toLowerCase() === name)];
const desc = (rs) =>
  rs.length
    ? rs
        .map(
          (r) =>
            `${r.status} ${r.mimeType} accept-ranges=${hdr(r, "accept-ranges")} content-range=${hdr(r, "content-range")} ${r.url}`
        )
        .join("; ")
    : "no response";

export async function checkShowcaseVideo(p, base, media) {
  const pathOf = (r) => new URL(r.url).pathname;
  await p.click('button[lang="en"]');
  await p.w(`document.querySelectorAll('video').length === 1 && ${vid("en")} !== null`, "en showcase player");

  const attrsJs = `(() => { const v = ${vid("en")}; return v.preload === 'none' && v.controls && v.hasAttribute('playsinline') && v.getAttribute('src') === ${J(`${base}${VIDEO}`)} && v.getAttribute('poster') === ${J(`${base}${POSTER}`)}; })()`;
  await p.ok(attrsJs, 'showcase video: expected one player under base path with preload="none"');
  assert(
    media.length > 0 && media.every((r) => pathOf(r) === `${base}${POSTER}`),
    `expected only poster before Play: ${desc(media)}`
  );
  assert(
    media.every((r) => r.status === 200 && r.mimeType === "image/webp"),
    `showcase poster responses: ${desc(media)}`
  );

  const posterJs = `(() => { const i = document.querySelector('[data-lang="zh-CN"] img[src$=${J(POSTER)}]'); return i?.complete === true && i.naturalWidth === ${W} && i.naturalHeight === ${H}; })()`;
  await p.w(posterJs, "showcase poster image", 10_000);

  const metaJs = `(() => { const v = ${vid("en")}; return new Promise((res, rej) => { v.addEventListener('error', () => rej(new Error('showcase video error ' + v.error?.code)), { once: true }); v.addEventListener('loadedmetadata', () => res({ width: v.videoWidth, height: v.videoHeight, seconds: v.duration }), { once: true }); v.preload = 'metadata'; v.load(); }); })()`;
  const meta = await p.ev(metaJs);
  assert(meta.width === W && meta.height === H, `showcase video is ${meta.width}×${meta.height}, expected ${W}×${H}`);
  assert(Math.abs(meta.seconds - SECONDS) < 0.1, `showcase video lasts ${meta.seconds}s, expected ${SECONDS}s`);

  await p.ev(`(() => { const v = ${vid("en")}; v.muted = true; return v.play(); })()`);
  await p.w(
    `(() => { const v = ${vid("en")}; return v !== null && !v.paused && v.currentTime > 0.25; })()`,
    "video playing",
    10_000
  );

  await p.click('button[lang="zh-CN"]');
  await p.w(`document.querySelectorAll('video').length === 1 && ${vid("zh-CN")} !== null`, "zh-CN showcase player");
  await p.ok(`${vid("zh-CN")}.paused === true`, "showcase video kept playing in the Chinese tree");
  await p.ok(
    `document.querySelector('[data-lang="en"] img[src$=${J(POSTER)}]') !== null`,
    "hidden en tree missing poster"
  );

  const vRes = media.filter((r) => pathOf(r) === `${base}${VIDEO}`);
  const is206 = (r) =>
    r.status === 206 &&
    r.mimeType === "video/mp4" &&
    hdr(r, "accept-ranges") === "bytes" &&
    /^bytes \d+-\d+\/\d+$/.test(hdr(r, "content-range") ?? "");
  assert(vRes.length > 0 && vRes.every(is206), `showcase video responses: ${desc(vRes)}`);
  await p.click('button[lang="en"]');
  await p.w(`${vid("en")} !== null`, "showcase player back in en tree");
}

export async function checkShowcaseVideoMobile(p) {
  const mobile = { width: 390, height: 844, deviceScaleFactor: 3, mobile: true };
  await p.cdp.send("Emulation.setDeviceMetricsOverride", mobile);
  try {
    await p.w(`window.innerWidth === 390`, "phone viewport");
    const l = await p.ev(
      `(() => { const { width, height, left, right } = ${vid("en")}.getBoundingClientRect(); return { width, height, left, right, innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth }; })()`
    );
    const j = JSON.stringify(l);
    assert(l.width > 0 && Math.abs(l.width / l.height - 16 / 9) < 0.01, `showcase player is not 16:9: ${j}`);
    assert(l.left >= 0 && l.right <= l.innerWidth, `showcase player leaves screen: ${j}`);
    assert(l.scrollWidth <= l.innerWidth, `page overflows horizontally on phone: ${j}`);
  } finally {
    await p.cdp.send("Emulation.clearDeviceMetricsOverride");
  }
}
