// Headless Chromium set up for rendering: the full Chromium build (not the headless shell), at a real device
// scale factor (not emulated: emulation draws cross-origin frames at the wrong resolution), the page exactly
// the viewport asked for, no scrollbars, no smooth or threaded scrolling, images decoded before they are drawn,
// notifications denied, and the recorder's runtime and cursor in every document before the page's scripts.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cursorShapes, cursorSvg, TenvideoError, type Size } from '@tensorworks-net/tenvideo';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from 'playwright';
import { installCursor, type PointerShapes } from './page/cursor.ts';
import { installRuntime, type RuntimeStatus } from './page/runtime.ts';

// The core's pointer drawings (the same a cursor() source draws), as SVG for the page, each placed so that its
// hot spot is at the cursor element's 0,0
function pointerShapes(): PointerShapes {
  const placed = (style: keyof PointerShapes) => {
    const [x, y] = cursorShapes[style].hotspot;
    return cursorSvg(style).replace('<svg ', `<svg class="${style}" style="left:${-x}px;top:${-y}px" `);
  };
  return { arrow: placed('arrow'), hand: placed('hand'), text: placed('text') };
}

export interface Session { browser: Browser; context: BrowserContext; page: Page; cdp: CDPSession }

// how far FreeType bends glyphs to the pixel grid (none keeps their drawn shapes)
export type Hinting = 'none' | 'slight' | 'medium' | 'full';

export interface LaunchOptions {
  viewport: Size;                    // CSS pixels
  pixelRatio: number;                // device pixels per CSS pixel
  colorScheme?: 'light' | 'dark';
  touch?: boolean;                   // a phone: touch events on, and the pointer a finger (coarse, no hover)
  locale?: string;
  timezone?: string;
  hinting?: Hinting;
  headlessShell?: boolean;           // Playwright's chromium-headless-shell instead of the full Chromium build
  fonts?: string;                    // a folder of extra fonts, added to the system's through a fontconfig file
  scratchDir: string;                // where that fontconfig file goes
}

export async function launch({ viewport, pixelRatio, colorScheme = 'light', touch = false, locale = 'en-US', timezone = 'America/New_York', hinting = 'none', headlessShell = false, fonts, scratchDir }: LaunchOptions): Promise<Session> {
  let env: Record<string, string> | undefined;
  if (fonts) {
    const conf = join(scratchDir, 'fonts.conf');
    mkdirSync(scratchDir, { recursive: true });
    writeFileSync(conf, `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>\n  <dir>${resolve(fonts)}</dir>\n</fontconfig>\n`);
    env = { ...(process.env as Record<string, string>), FONTCONFIG_FILE: conf };
  }
  let browser: Browser;
  try {
    browser = await chromium.launch({
      ...(headlessShell ? {} : { channel: 'chromium' }),
      ...(env ? { env } : {}),
      args: [
        `--force-device-scale-factor=${pixelRatio}`,
        `--window-size=${viewport.width},${viewport.height}`,
        '--hide-scrollbars',
        '--disable-smooth-scrolling',
        '--disable-threaded-scrolling',
        '--disable-threaded-animation',
        '--disable-checker-imaging',             // images decoded before the frame that shows them, never a blank tile
        '--run-all-compositor-stages-before-draw',
        `--font-render-hinting=${hinting}`,
        '--disable-notifications',
        '--deny-permission-prompts',
        '--mute-audio',
        // (a phone's: a finger swiped sideways is never Back, and Chromium never zooms on its own)
        `--disable-features=IsolateOrigins,site-per-process,LocalNetworkAccessChecks,Translate,MediaRouter${touch ? ',OverscrollHistoryNavigation,TouchpadOverscrollHistoryNavigation' : ''}`,
        '--disable-site-isolation-trials',       // (a cross-site frame is laid out at the right size)
        ...(touch ? ['--blink-settings=primaryHoverType=1,availableHoverTypes=1,primaryPointerType=2,availablePointerTypes=2', '--touch-events=enabled', '--overscroll-history-navigation=0', '--pull-to-refresh=0'] : [])
      ]
    });
  } catch (error) {
    if (/Executable doesn't exist|browserType\.launch/.test((error as Error).message) && /install/.test((error as Error).message))
      throw new TenvideoError(`Chromium is not installed for this version of Playwright. Run: npx playwright install chromium`);
    throw error;
  }
  // (Chromium is running from here: if setting it up fails, it is closed again, or the render would never end)
  try {
    const context = await browser.newContext({ viewport: null, hasTouch: touch, colorScheme, locale, timezoneId: timezone, reducedMotion: 'no-preference', permissions: [] });
    // (a finger held down across frames is a long press to Chromium, whose clock is real time: its context menu
    // would land on the page mid-drag. The recorder never presses for a menu, so none but a mouse's gets through.)
    if (touch) await context.addInitScript(() => addEventListener('contextmenu', event => {
      if ((event as PointerEvent).pointerType !== 'mouse') { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true));
    await context.addInitScript(installRuntime);
    await context.addInitScript(installCursor, pointerShapes());
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await fitWindow(page, cdp, viewport);
    return { browser, context, page, cdp };
  } catch (error) {
    await browser.close().catch(() => {});
    throw error;
  }
}

// headless keeps part of the window's height for itself: grow the window until the page is exactly `size`. At
// a fractional scale (2.5×) some sizes fall between two window heights: within a pixel or two, the page is then
// held at `size` by the device metrics, keeping the window's own scale (deviceScaleFactor 0).
async function fitWindow(page: Page, cdp: CDPSession, size: Size) {
  const { windowId } = await cdp.send('Browser.getWindowForTarget');
  for (let tries = 0; tries < 3; tries++) {
    const [width, height] = await page.evaluate(() => [innerWidth, innerHeight]);
    if (width === size.width && height === size.height) return;
    const { bounds } = await cdp.send('Browser.getWindowBounds', { windowId });
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width! + size.width - width, height: bounds.height! + size.height - height } });
  }
  let now = await page.evaluate(() => [innerWidth, innerHeight]);
  if (Math.abs(now[0] - size.width) <= 2 && Math.abs(now[1] - size.height) <= 2) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 0, mobile: false });
    now = await page.evaluate(() => [innerWidth, innerHeight]);
    if (now[0] === size.width && now[1] === size.height) return;
  }
  throw new TenvideoError(`Chromium would not make the page ${size.width}×${size.height} CSS px (it is ${now.join('×')})${now[0] > size.width || now[1] > size.height ? ': its windows have a smallest size. Give a larger \`viewport\` and scale the layer down instead' : ''}`);
}

const status = (page: Page) => page.evaluate(() => window.__rec!.status()).catch(() => null as RuntimeStatus | null);

// Waits in real time until the page is quiet: no fetch of its own in flight, no message from its workers for
// `quietMs`, at least `minMs` after starting, at most `maxMs`. Returns how long it waited.
export async function settle(page: Page, { minMs = 0, quietMs = 120, maxMs = 5000 } = {}): Promise<number> {
  const began = Date.now();
  let last = await status(page);
  let stillSince = Date.now();
  for (;;) {
    const waited = Date.now() - began;
    if (waited >= maxMs) return waited;
    if (waited >= minMs && Date.now() - stillSince >= quietMs) return waited;
    await new Promise(resolve => setTimeout(resolve, 15));
    const now = await status(page);
    if (!now || !last || now.activity !== last.activity || now.pending > 0) stillSince = Date.now();
    last = now;
  }
}

// Everything a first frame needs: the page loaded, its fonts and images decoded, and quiet for a while. Returns
// what is still loading, if anything is.
export async function ready(page: Page, { quietMs = 600, maxMs = 20_000 } = {}): Promise<string | undefined> {
  await page.waitForLoadState('load');
  await page.waitForLoadState('networkidle', { timeout: maxMs }).catch(() => {});
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => (image.complete ? null : image.decode().catch(() => null))));
  });
  await settle(page, { quietMs, maxMs });
  const now = await status(page);
  return now && (now.images > 0 || now.fonts !== 'loaded') ? `still loading: ${now.images} images, fonts ${now.fonts}` : undefined;
}
