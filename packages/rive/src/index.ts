// @tensorworks-net/tenvideo-rive: Rive animations (.riv) as Tenvideo sources, drawn by Rive's own runtime.
//
//   import { rive } from '@tensorworks-net/tenvideo-rive';
//   layer(rive('switch.riv', { stateMachine: 'Switch', inputs: { On: t => t > 1.5 } }), { scale: 2 })
//
// The runtime (@rive-app/canvas-advanced) runs in a headless Chromium that is started for the render and shared by
// every Rive layer in it: Playwright and Chromium have to be installed (npx playwright install chromium).
export { rive, riveFit, riveInfo, type RiveAlign, type RiveAnimation, type RiveFit, type RiveInputValue, type RiveOptions, type RiveSource } from './rive.ts';
export { closeRive, configureRive, riveRunnerInfo, type RiveRunnerInfo, type RiveSettings } from './runner.ts';
export type { InputKind, LoopKind, RiveAnimationInfo, RiveArtboardInfo, RiveAssetInfo, RiveFileInfo, RiveStateMachineInfo } from './engine.ts';
