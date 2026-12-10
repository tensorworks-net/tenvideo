// Frame capture: a lossless PNG of the page at device-pixel resolution (CDP Page.captureScreenshot, straight from
// the compositor's surface), optionally a camera region drawn at a higher scale.
import type { CDPSession } from 'playwright';
import type { Clip } from './camera.ts';

export async function capture(cdp: CDPSession, clip?: Clip): Promise<Buffer> {
  const { data } = await cdp.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
    optimizeForSpeed: true, // (lighter zlib settings: still lossless)
    ...(clip ? { clip } : {})
  });
  return Buffer.from(data, 'base64');
}
