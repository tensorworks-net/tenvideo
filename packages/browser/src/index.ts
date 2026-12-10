// @tensorworks-net/tenvideo-browser: frame-exact recordings of real web pages, as Tenvideo sources.
//
//   import { browser } from '@tensorworks-net/tenvideo-browser';
//
//   export default browser({
//     name: 'sign-up',
//     url: 'http://localhost:3000',
//     async play(demo) {
//       await demo.click(demo.page.getByLabel('Email'));
//       await demo.type('ada@example.com');
//       await demo.press('Enter');
//       await demo.pause(1.5);
//     }
//   });
export { browser, desktopViewport, phoneViewport, type BrowserOptions, type BrowserSource, type Stage } from './recording.ts';
export { Demo, type CameraOptions, type ClickOptions, type DragStop, type MoveOptions, type PointOptions, type Target, type TypeOptions } from './director.ts';
export { Camera, contains, type Clip, type Shot } from './camera.ts';
export type { Point } from './input.ts';
export type { FrameRecord, InputMoment, SettleOptions } from './timeline.ts';
export { checkRecording, type RecordingData, type RecordingReport } from './verify.ts';
export { ready, settle, type Hinting } from './chromium.ts';
