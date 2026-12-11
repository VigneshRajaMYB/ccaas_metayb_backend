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
import { attemptDemoLogin } from './demo-login.js';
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
 * Open the product website in a hidden headless Chromium. If `demoAuth` is
 * provided, sign in while still hidden so credentials are never shown on
 * screen. Nothing is shared until `show()`: then the page is published to the
 * room as a screen-share track; `hide()` stops sharing and keeps the browser.
 */
export async function createSiteBrowser({ room, websiteUrl, demoAuth = null, logger }) {
  const guard = createSiteGuard(websiteUrl, demoAuth?.loginUrl ? [demoAuth.loginUrl] : []);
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
        const inFixedLayer = (el) => {
          for (let node = el; node && node !== document.body; node = node.parentElement) {
            if (getComputedStyle(node).position === 'fixed') return true;
          }
          return false;
        };
        // Real page sections only: decorative fixed layers (e.g. a 3D hero scene) can't be shown.
        const visible = (el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && !inFixedLayer(el);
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

    // Wait until the page stops moving (smooth-scroll libraries animate after input).
    const settle = async () => {
      let last = -1;
      let stable = 0;
      for (let i = 0; i < 40 && stable < 3; i++) {
        await page.waitForTimeout(100);
        const y = await page.evaluate(() => window.scrollY);
        stable = Math.abs(y - last) < 1 ? stable + 1 : 0;
        last = y;
      }
      return Math.round(last);
    };

    // Scroll like a person (mouse wheel) so smooth-scroll libraries such as Lenis stay
    // in sync. Direct window.scrollTo() gets pulled back by them, making the page jump.
    const scrollToY = async (targetY) => {
      const { y, max } = await page.evaluate(() => ({
        y: window.scrollY,
        max: document.documentElement.scrollHeight - window.innerHeight,
      }));
      const target = Math.max(0, Math.min(max, Math.round(targetY)));
      let remaining = target - y;
      await page.mouse.move(WIDTH / 2, HEIGHT / 2);
      while (Math.abs(remaining) > 1) {
        const step = Math.sign(remaining) * Math.min(Math.abs(remaining), 900);
        await page.mouse.wheel(0, step);
        remaining -= step;
        await page.waitForTimeout(60);
      }
      let now = await settle();
      if (Math.abs(now - target) > 80) {
        // The wheel was absorbed (e.g. by an inner scroll area): jump directly instead.
        await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), target);
        now = await settle();
      }
      return now;
    };

    // Text currently visible in the viewport (headings marked), for the agent to narrate.
    const visibleContent = () =>
      page.evaluate(() => {
        const vh = window.innerHeight;
        const lines = [];
        let length = 0;
        // Really on screen: the element (or its child) is what you'd hit at its centre,
        // so text under overlays or on faded background layers is ignored.
        const inFixedLayer = (el) => {
          for (let node = el; node && node !== document.body; node = node.parentElement) {
            if (getComputedStyle(node).position === 'fixed') return true;
          }
          return false;
        };
        const onTop = (el, r) => {
          const x = Math.min(Math.max(r.left + r.width / 2, 1), window.innerWidth - 1);
          const y = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1);
          const hit = document.elementFromPoint(x, y);
          return !!hit && (el === hit || el.contains(hit) || hit.contains(el));
        };
        for (const el of document.querySelectorAll('h1, h2, h3, h4, p, li')) {
          const r = el.getBoundingClientRect();
          if (r.height === 0 || r.bottom < 60 || r.top > vh - 20) continue;
          if (el.closest('header, nav, footer') || inFixedLayer(el) || !onTop(el, r)) continue;
          const text = el.innerText.trim().replace(/\s+/g, ' ');
          if (text.length < 3) continue;
          const line = /^H\d$/.test(el.tagName) ? `## ${text}` : text;
          if (lines.includes(line)) continue;
          lines.push(line);
          length += line.length;
          if (length > 900) break;
        }
        return lines.join('\n');
      });

    const goto = async (url) => {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
      await page.waitForLoadState('load', { timeout: 5000 }).catch(() => {});
      await dismissCookieBanner();
    };

    let authStatus = {
      configured: Boolean(demoAuth?.email && demoAuth?.password),
      authenticated: false,
      error: null,
    };

    const runHiddenAuth = async () => {
      if (!authStatus.configured) return { ok: true, authenticated: false };
      const result = await attemptDemoLogin(page, {
        loginUrl: demoAuth.loginUrl,
        websiteUrl,
        email: demoAuth.email,
        password: demoAuth.password,
        guard,
        logger,
      });
      authStatus = {
        configured: true,
        authenticated: result.authenticated,
        error: result.error ?? null,
      };
      return result;
    };

    if (authStatus.configured) {
      await runHiddenAuth().catch((error) => {
        logger?.warn({ err: error }, 'Pre-login in hidden demo browser failed');
      });
    } else {
      await goto(guard.rootUrl).catch((error) => {
        logger?.warn({ err: error, url: guard.rootUrl }, 'Opening the product website failed');
      });
    }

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

      getAuthStatus: () => ({ ...authStatus }),

      loginDemo: () =>
        serial(async () => {
          if (stopped) return { ok: false, authenticated: false, error: 'Browser stopped' };
          // Hide screen share during login so credentials are never streamed to visitors.
          if (sharing) await unpublish();
          const result = await runHiddenAuth();
          return result.ok ? { ...result, ...(await describePage()) } : result;
        }),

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

      /** Scroll the page; returns what is now visible so the agent can talk about it. */
      scroll: (direction) =>
        serial(async () => {
          const { y, vh, max } = await page.evaluate(() => ({
            y: window.scrollY,
            vh: window.innerHeight,
            max: document.documentElement.scrollHeight - window.innerHeight,
          }));
          const step = (direction === 'up' ? -1 : 1) * vh * 0.75;
          const target = direction === 'top' ? 0 : direction === 'bottom' ? max : y + step;
          let now = await scrollToY(target);
          let visible = await visibleContent();
          // Skip past purely decorative stretches (scroll animations) to the next readable content.
          for (let i = 0; i < 8 && !visible && (direction === 'up' || direction === 'down'); i++) {
            if ((direction === 'down' && now >= max - 5) || (direction === 'up' && now <= 5)) break;
            now = await scrollToY(now + step);
            visible = await visibleContent();
          }
          return {
            ok: true,
            atTop: now <= 5,
            atBottom: now >= max - 5,
            visible: visible || '(mostly images or animation; no readable text in view)',
          };
        }),

      /**
       * Find the part of the current page that best matches a topic (heading, tab,
       * or a phrase), scroll it into view, outline it, and return what is visible.
       */
      showSection: (topic) =>
        serial(async () => {
          const found = await page.evaluate(findSectionInPage, topic);
          if (!found) {
            const { headings } = await describePage();
            return {
              ok: false,
              error: `"${topic}" is not on this page. Sections here: ${headings.join(' | ') || 'none found'}.`,
            };
          }
          const target = page.locator('[data-mm-target]').first();
          await scrollToY(found.y - 140); // leave room for sticky site headers
          // Tabs / chip strips (e.g. a carousel of solution areas): select it so its content shows.
          if (found.clickable) {
            await target.click({ timeout: 2000 }).catch(() => {});
            await page.waitForTimeout(500);
          }
          await target.evaluate(drawOutline).catch(() => {});
          return { ok: true, section: found.text, visible: (await visibleContent()) || found.text };
        }),
      currentPage: () => serial(describePage),
    };
  } catch (error) {
    stopped = true;
    await browser.close().catch(() => {});
    throw error;
  }
}

/** In-page: mark and locate the element that best matches a topic. */
function findSectionInPage(topic) {
  document.querySelectorAll('[data-mm-target]').forEach((el) => el.removeAttribute('data-mm-target'));
  const words = (text) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2);
  const query = [...new Set(words(topic))];
  const phrase = topic.toLowerCase().trim();
  if (!query.length && !phrase) return null;

  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || style.visibility === 'hidden' || style.display === 'none') return false;
    // Opacity is not checked: sections often fade in only once scrolled to.
    return !inFixedLayer(el);
  };
  // Fixed layers are sticky headers or decorative scenes (e.g. a 3D hero), not page sections.
  const inFixedLayer = (el) => {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (getComputedStyle(node).position === 'fixed') return true;
    }
    return false;
  };
  const isTabLike = (el) =>
    el.getAttribute('role') === 'tab' ||
    !!el.closest('[role=tablist]') ||
    (el.tagName === 'BUTTON' &&
      el.getAttribute('type') !== 'submit' && // a bare <button> defaults to type=submit
      !el.closest('form') &&
      (el.parentElement?.querySelectorAll(':scope > button').length ?? 0) >= 3);

  let best = null;
  for (const el of document.querySelectorAll('h1, h2, h3, h4, h5, [role=heading], [role=tab], button, strong')) {
    if (!isVisible(el) || el.closest('header, nav, footer')) continue;
    const text = el.innerText.trim().replace(/\s+/g, ' ');
    if (!text || text.length > 140) continue;
    if (el.tagName === 'BUTTON' && !isTabLike(el)) continue;
    const own = words(text);
    const around = words((el.parentElement?.innerText ?? '').slice(0, 500));
    let score = 0;
    for (const w of query) {
      if (own.includes(w)) score += 3;
      else if (around.includes(w)) score += 1;
    }
    if (phrase && text.toLowerCase().includes(phrase)) score += 6;
    if (/^H[1-4]$/.test(el.tagName)) score += 0.5;
    score -= own.length * 0.05; // prefer a short, exact heading over a long sentence
    if (!best || score > best.score) best = { el, score, text };
  }
  if (!best || best.score < 3) return null;

  best.el.setAttribute('data-mm-target', '1');
  const r = best.el.getBoundingClientRect();
  return { text: best.text, y: r.top + window.scrollY, clickable: isTabLike(best.el) };
}

/** In-page: outline an element for a few seconds (document coordinates, so it scrolls with it). */
function drawOutline(el) {
  const r = el.getBoundingClientRect();
  const box = document.createElement('div');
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
}
