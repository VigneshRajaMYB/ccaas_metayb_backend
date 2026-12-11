import {
  LocalVideoTrack,
  TrackPublishOptions,
  TrackSource,
  VideoBufferType,
  VideoFrame,
  VideoSource,
} from '@livekit/rtc-node';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { createSiteGuard } from './site-guard.js';

const WIDTH = 1280;
const HEIGHT = 720;
// Re-send the last frame this often so a still page doesn't look frozen to viewers.
const KEEPALIVE_MS = 1000;
const NAV_TIMEOUT_MS = 25_000;
// ~12 fps is plenty for a website and keeps CPU (JPEG decode + RGBA copy) low.
const MIN_FRAME_GAP_MS = 80;

const COOKIE_BUTTON = /^(accept( all)?( cookies)?|i agree|agree|allow( all)?( cookies)?|got it|ok(ay)?|i understand)$/i;

/**
 * Open the product website in a hidden headless Chromium. Nothing is shared
 * until `show()`: then the page is published to the room as a screen-share
 * track; `hide()` stops sharing and keeps the browser for later.
 */
export async function createSiteBrowser({ room, websiteUrl, logger }) {
  const guard = createSiteGuard(websiteUrl);
  const browser = await chromium.launch({ headless: true });
  let stopped = false;

  try {
    const context = await browser.newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
      acceptDownloads: false,
      locale: 'en-US',
    });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });

    const page = await context.newPage();

    // Only the main frame is restricted: embedded videos/maps from other hosts still load.
    await context.route('**/*', (route) => {
      const request = route.request();
      if (request.isNavigationRequest() && request.frame() === page.mainFrame() && !guard.isAllowed(request.url())) {
        logger?.info({ url: request.url() }, 'Blocked navigation outside the product site');
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    // Links that open a new tab or window would escape the screencast; close them.
    context.on('page', (extra) => {
      if (extra !== page) extra.close().catch(() => {});
    });
    page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

    // --- video pipeline: CDP screencast (JPEG) -> sharp (RGBA) -> LiveKit VideoSource.
    // The source/track exist only while sharing.
    let source = null;
    let publication = null;
    let sharing = false;

    const cdp = await context.newCDPSession(page);
    let lastFrame = null;
    let lastSentAt = 0; // any send, including keepalive repeats
    let lastNewFrameAt = 0; // newly converted frames only (for throttling)
    let busy = false;
    let pendingJpeg = null;
    let pumpTimer = null;

    const send = (frame) => {
      if (!sharing || !source) return;
      source.captureFrame(frame);
      lastSentAt = Date.now();
    };

    const convert = async (jpegBase64) => {
      try {
        const rgba = await sharp(Buffer.from(jpegBase64, 'base64'))
          .resize(WIDTH, HEIGHT, { fit: 'contain', background: '#ffffff' })
          .ensureAlpha()
          .raw()
          .toBuffer();
        if (stopped || !sharing) return;
        lastFrame = new VideoFrame(new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.length), WIDTH, HEIGHT, VideoBufferType.RGBA);
        lastNewFrameAt = Date.now();
        send(lastFrame);
      } catch (error) {
        logger?.warn({ err: error }, 'Screencast frame conversion failed');
      }
    };

    // Chrome only emits frames when the page changes, so never drop the newest one:
    // coalesce bursts and always render the latest pending frame, at most ~12 fps.
    const pump = () => {
      if (stopped || !sharing || busy || pumpTimer || !pendingJpeg) return;
      const wait = MIN_FRAME_GAP_MS - (Date.now() - lastNewFrameAt);
      if (wait > 0) {
        pumpTimer = setTimeout(() => {
          pumpTimer = null;
          pump();
        }, wait);
        return;
      }
      const jpeg = pendingJpeg;
      pendingJpeg = null;
      busy = true;
      convert(jpeg).finally(() => {
        busy = false;
        pump();
      });
    };

    cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      if (stopped || !sharing) return;
      pendingJpeg = data;
      pump();
    });

    const startScreencast = async () => {
      await cdp.send('Page.stopScreencast').catch(() => {});
      await cdp
        .send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 })
        .catch((error) => logger?.warn({ err: error }, 'Could not start screencast'));
    };

    // Chromium may swap renderers on cross-site navigation; restarting keeps frames flowing.
    page.on('load', () => {
      if (!stopped && sharing) startScreencast();
    });

    const keepalive = setInterval(() => {
      if (lastFrame && sharing && !stopped && Date.now() - lastSentAt >= KEEPALIVE_MS) send(lastFrame);
    }, KEEPALIVE_MS);

    const unpublish = async () => {
      sharing = false;
      clearTimeout(pumpTimer);
      pumpTimer = null;
      pendingJpeg = null;
      lastFrame = null;
      await cdp.send('Page.stopScreencast').catch(() => {});
      if (publication?.sid) await room.localParticipant?.unpublishTrack(publication.sid).catch(() => {});
      publication = null;
      await source?.close?.();
      source = null;
    };

    // --- actions are serialised so overlapping tool calls can't fight over the page
    let queue = Promise.resolve();
    const serial = (fn) => {
      const run = queue.then(fn, fn);
      queue = run.catch(() => {});
      return run;
    };

    const dismissCookieBanner = async () => {
      try {
        const button = page.getByRole('button', { name: COOKIE_BUTTON }).first();
        if (await button.isVisible({ timeout: 1500 })) await button.click({ timeout: 1500 });
      } catch {
        // No banner, or not clickable; carry on.
      }
    };

    const describePage = async () => {
      const info = await page.evaluate((baseHost) => {
        const visible = (el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
          .filter(visible)
          .map((h) => h.innerText.trim().replace(/\s+/g, ' '))
          .filter(Boolean)
          .slice(0, 15);
        const seen = new Set();
        const links = [];
        for (const a of document.querySelectorAll('a[href]')) {
          const text = a.innerText.trim().replace(/\s+/g, ' ');
          let url;
          try {
            url = new URL(a.href);
          } catch {
            continue;
          }
          const host = url.hostname.replace(/^www\./, '');
          if (!text || text.length > 60 || seen.has(url.href)) continue;
          if (host !== baseHost && !host.endsWith(`.${baseHost}`)) continue;
          seen.add(url.href);
          links.push(`${text} -> ${url.href}`);
          if (links.length >= 20) break;
        }
        return { headings, links };
      }, guard.baseHost);
      return { url: page.url(), title: await page.title(), ...info };
    };

    const goto = async (url) => {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
      await page.waitForLoadState('load', { timeout: 5000 }).catch(() => {});
      await dismissCookieBanner();
    };

    await goto(guard.rootUrl).catch((error) => {
      logger?.warn({ err: error, url: guard.rootUrl }, 'Opening the product website failed');
    });

    const stop = async () => {
      if (stopped) return;
      clearInterval(keepalive);
      await unpublish();
      stopped = true;
      await browser.close().catch(() => {});
    };

    return {
      stop,

      isSharing: () => sharing,

      /** Start sharing the browser as a screen-share track (no-op if already sharing). */
      show: () =>
        serial(async () => {
          if (sharing || stopped) return;
          source = new VideoSource(WIDTH, HEIGHT);
          const track = LocalVideoTrack.createVideoTrack('website', source);
          publication = await room.localParticipant.publishTrack(
            track,
            new TrackPublishOptions({ source: TrackSource.SOURCE_SCREENSHARE, simulcast: false }),
          );
          sharing = true;
          lastNewFrameAt = 0;
          await startScreencast(); // Chrome sends the current frame straight away
        }),

      /** Stop sharing; the page stays open for the next show(). */
      hide: () => serial(unpublish),

      /** Navigate to a page of the product site. Refuses any other website. */
      openPage: (rawUrl) =>
        serial(async () => {
          const url = guard.resolve(rawUrl);
          if (!url) return { ok: false, error: `Only pages on ${guard.baseHost} can be shown.` };
          try {
            await goto(url);
            return { ok: true, ...(await describePage()) };
          } catch (error) {
            return { ok: false, error: `The page did not load (${error.message.split('\n')[0]}).` };
          }
        }),

      scroll: (direction) =>
        serial(async () => {
          await page.evaluate((dir) => {
            const step = Math.round(window.innerHeight * 0.8);
            if (dir === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
            else if (dir === 'bottom') window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
            else window.scrollBy({ top: dir === 'up' ? -step : step, behavior: 'smooth' });
          }, direction);
          await page.waitForTimeout(600);
          return { ok: true, scrollY: await page.evaluate(() => Math.round(window.scrollY)) };
        }),

      /** Scroll a piece of visible text into view and outline it for a few seconds. */
      highlight: (text) =>
        serial(async () => {
          const target = page.getByText(text, { exact: false }).filter({ visible: true }).first();
          if ((await target.count()) === 0) {
            return { ok: false, error: `Could not find "${text}" on this page.` };
          }
          // Scroll via the DOM: Playwright's actionability wait times out on animated sites.
          await target.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })).catch(() => {});
          await page.waitForTimeout(700);
          await target
            .evaluate((el) => {
              const r = el.getBoundingClientRect();
              const box = document.createElement('div');
              // Absolute (document) coordinates so the outline stays on the text if the page scrolls.
              Object.assign(box.style, {
                position: 'absolute',
                left: `${r.left + window.scrollX - 8}px`,
                top: `${r.top + window.scrollY - 6}px`,
                width: `${r.width + 16}px`,
                height: `${r.height + 12}px`,
                border: '3px solid #f59e0b',
                borderRadius: '10px',
                boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.18)',
                pointerEvents: 'none',
                zIndex: '2147483647',
                transition: 'opacity 0.4s',
              });
              document.body.appendChild(box);
              setTimeout(() => {
                box.style.opacity = '0';
                setTimeout(() => box.remove(), 500);
              }, 4500);
            })
            .catch(() => {});
          return { ok: true };
        }),

      currentPage: () => serial(describePage),
    };
  } catch (error) {
    stopped = true;
    await browser.close().catch(() => {});
    throw error;
  }
}
