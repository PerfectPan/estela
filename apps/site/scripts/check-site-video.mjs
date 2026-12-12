import { assert, click, evaluate, waitFor } from './check-site-cdp.mjs'

// The landing copy says 32 seconds at 1920 × 1080; a video of another length or size is a copy change too.
const VIDEO = 'media/estela-showcase.mp4'
const POSTER = 'media/estela-showcase-poster.webp'
const SECONDS = 32
const SIZE = [1920, 1080]

const VIDEO_OF = lang => `document.querySelector('[data-lang="${lang}"] video')`

// Chrome reports a media response's `Content-Range` in its canonical casing next to the server's own lowercase names.
function headerOf(response, name) {
  const key = Object.keys(response.headers).find(candidate => candidate.toLowerCase() === name)
  return key === undefined ? undefined : response.headers[key]
}

function describeResponses(responses) {
  const line = r =>
    `${r.status} ${r.mimeType} accept-ranges=${headerOf(r, 'accept-ranges')} content-range=${headerOf(r, 'content-range')} ${r.url}`
  return responses.length > 0 ? responses.map(line).join('; ') : 'no response'
}

/**
 * Verifies the showcase video on the landing `cdp` has open. `media` holds the responses from under `base`media/`
 * since the navigation that loaded the page. Only the shown tree has a player, which asks for nothing but its
 * poster until it loads; the metadata and the first frames then load from under `base`, with the server answering
 * the video's byte range with 206; and a language switch while it plays leaves one paused player, in the tree that
 * is shown. Returns with the page on English.
 */
export async function checkShowcaseVideo({ cdp, base, media }) {
  const pathnameOf = response => new URL(response.url).pathname
  // The landing opens on the reader's language, which a Chinese system sets to Chinese; the check starts on English.
  await click(cdp, 'button[lang="en"]')
  await waitFor(
    () => evaluate(cdp, `document.querySelectorAll('video').length === 1 && ${VIDEO_OF('en')} !== null`),
    'showcase player in the en tree',
  )

  // One player, in the shown tree, held back by preload="none": nothing under media/ but the poster was requested.
  assert(
    await evaluate(
      cdp,
      `(() => {
        const video = ${VIDEO_OF('en')};
        return video.preload === 'none' && video.controls === true && video.hasAttribute('playsinline')
          && video.getAttribute('src') === ${JSON.stringify(`${base}${VIDEO}`)}
          && video.getAttribute('poster') === ${JSON.stringify(`${base}${POSTER}`)};
      })()`,
    ),
    'showcase video: expected one player with its video and poster under the base path, preload="none"',
  )
  assert(
    media.length > 0 && media.every(r => pathnameOf(r) === `${base}${POSTER}`),
    `expected only the showcase poster before Play, got: ${describeResponses(media)}`,
  )
  assert(
    media.every(r => r.status === 200 && r.mimeType === 'image/webp'),
    `showcase poster responses: ${describeResponses(media)}`,
  )
  // The hidden tree shows the poster as an image: the one element whose load state the page can report.
  await waitFor(
    () =>
      evaluate(
        cdp,
        `(() => {
          const poster = document.querySelector('[data-lang="zh-CN"] img[src$=${JSON.stringify(POSTER)}]');
          return poster?.complete === true && poster.naturalWidth === ${SIZE[0]} && poster.naturalHeight === ${SIZE[1]};
        })()`,
      ),
    'showcase poster image',
    10_000,
  )

  const metadata = await evaluate(
    cdp,
    `(() => {
      const video = ${VIDEO_OF('en')};
      return new Promise((resolve, reject) => {
        video.addEventListener(
          'error',
          () => reject(new Error('showcase video error ' + video.error?.code)),
          { once: true },
        );
        video.addEventListener(
          'loadedmetadata',
          () => resolve({ width: video.videoWidth, height: video.videoHeight, seconds: video.duration }),
          { once: true },
        );
        video.preload = 'metadata';
        video.load();
      });
    })()`,
  )
  assert(
    metadata.width === SIZE[0] && metadata.height === SIZE[1],
    `showcase video is ${metadata.width}×${metadata.height}, expected ${SIZE.join('×')}`,
  )
  assert(Math.abs(metadata.seconds - SECONDS) < 0.1, `showcase video lasts ${metadata.seconds}s, expected ${SECONDS}s`)

  await evaluate(cdp, `(() => { const video = ${VIDEO_OF('en')}; video.muted = true; return video.play(); })()`)
  await waitFor(
    () =>
      evaluate(
        cdp,
        `(() => { const video = ${VIDEO_OF('en')}; return video !== null && !video.paused && video.currentTime > 0.25; })()`,
      ),
    'showcase video playing',
    10_000,
  )

  // Switching language while it plays: the player leaves the English tree, and the one in the Chinese tree has not started.
  await click(cdp, 'button[lang="zh-CN"]')
  await waitFor(
    () => evaluate(cdp, `document.querySelectorAll('video').length === 1 && ${VIDEO_OF('zh-CN')} !== null`),
    'showcase player in the zh-CN tree',
  )
  assert(await evaluate(cdp, `${VIDEO_OF('zh-CN')}.paused === true`), 'showcase video kept playing in the Chinese tree')
  assert(
    await evaluate(cdp, `document.querySelector('[data-lang="en"] img[src$=${JSON.stringify(POSTER)}]') !== null`),
    'hidden English tree does not show the showcase poster',
  )

  const videoResponses = media.filter(response => pathnameOf(response) === `${base}${VIDEO}`)
  assert(
    videoResponses.length > 0
      && videoResponses.every(
        r =>
          r.status === 206
          && r.mimeType === 'video/mp4'
          && headerOf(r, 'accept-ranges') === 'bytes'
          && /^bytes \d+-\d+\/\d+$/.test(headerOf(r, 'content-range') ?? ''),
      ),
    `showcase video responses: ${describeResponses(videoResponses)}`,
  )

  await click(cdp, 'button[lang="en"]')
  await waitFor(() => evaluate(cdp, `${VIDEO_OF('en')} !== null`), 'showcase player back in the en tree')
}

/** Verifies the player on a phone viewport: 16:9, inside the screen, and the page has no horizontal overflow. */
export async function checkShowcaseVideoMobile({ cdp }) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true })
  try {
    await waitFor(() => evaluate(cdp, `window.innerWidth === 390`), 'phone viewport')
    const layout = await evaluate(
      cdp,
      `(() => {
        const { width, height, left, right } = ${VIDEO_OF('en')}.getBoundingClientRect();
        return { width, height, left, right, innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth };
      })()`,
    )
    assert(
      layout.width > 0 && Math.abs(layout.width / layout.height - 16 / 9) < 0.01,
      `showcase player is not 16:9: ${JSON.stringify(layout)}`,
    )
    assert(
      layout.left >= 0 && layout.right <= layout.innerWidth,
      `showcase player leaves the screen: ${JSON.stringify(layout)}`,
    )
    assert(layout.scrollWidth <= layout.innerWidth, `page overflows horizontally on a phone: ${JSON.stringify(layout)}`)
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride')
  }
}
