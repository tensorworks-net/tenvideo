// A recording of a real web page: the page's clock is stopped and moved a frame at a time, so every frame is the
// page at exactly its moment, however long Chromium takes to draw it. The pointer, the typing and the camera are
// laid out in seconds of video.
//
//   npx playwright install chromium        (once)
//   npx tenvideo render examples/browser.ts
//   npx tenvideo render examples/browser.ts --set task="Ship it" --set zoom=2
//
// `launchList()` makes the recording with other values; `recording` is the one with its own, which promo.ts uses.
import { browser, type BrowserSource } from '@tensorworks-net/tenvideo-browser';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface LaunchListOptions {
  task?: string;         // what is typed into the list
  zoom?: number;         // how far the camera goes in while it is typed. Default 1.6
  pace?: number;         // seconds to wait between the steps. Default 0.9
  name?: string;
}

export function launchList({ task = 'Record the launch video', zoom = 1.6, pace = 0.9, name = 'launch list' }: LaunchListOptions = {}): BrowserSource {
  return browser({
    name,
    url: pathToFileURL(join(import.meta.dirname, 'site/index.html')).href,
    viewport: [1920, 1080],
    cache: true,
    // (a recording is kept until its script changes; these values are not in the script, so they are named here)
    version: JSON.stringify([task, zoom, pace]),

    async play(demo) {
      const field = demo.page.getByLabel('New task');
      await demo.pause(0.8);
      await demo.click(field);
      // (the camera moves while the typing goes on)
      await demo.camera.zoomTo(demo.page.locator('main'), { zoom, padding: 40, duration: 1.1 });
      await demo.type(task);
      await demo.pause(0.3);
      await demo.click(demo.page.getByRole('button', { name: 'Add' }));
      demo.mark('added');
      await demo.pause(pace);
      await demo.click(demo.page.getByRole('checkbox').first());
      demo.mark('done');
      await demo.pause(pace);
      await demo.camera.reset({ duration: 1, wait: true });
      await demo.pause(0.8);
    }
  });
}

export const recording = launchList();

export default launchList;
