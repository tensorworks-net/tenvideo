// The engine: what runs in the page. It is handed Rive's runtime (@rive-app/canvas-advanced, loaded from
// node_modules) and keeps the files and players Node asks for: it sets a player's animations to a time or steps
// its state machine forward, draws it to a canvas and sends the pixels back. It is one function with no imports of
// its own, because it is sent to the page as text (see runner.ts). What to step and when is decided in Node
// (rive.ts); this side only does as it is told.
//
// It runs in the page itself, not a worker: the canvas runtime hands what Canvas 2D cannot draw (feathered
// edges, image meshes) to a WebGL 2 canvas it makes with `document`, and decodes images with `Image`.

export interface EngineConfig { socket: string; wasm: string }

export type InputKind = 'number' | 'boolean' | 'trigger';
export type LoopKind = 'oneShot' | 'loop' | 'pingPong';
export interface RiveAnimationInfo { name: string; duration: number; fps: number; loop: LoopKind; start: number }
export interface RiveStateMachineInfo { name: string; inputs: { name: string; kind: InputKind }[] }
export interface RiveArtboardInfo { name: string; width: number; height: number; animations: RiveAnimationInfo[]; stateMachines: RiveStateMachineInfo[] }
export interface RiveAssetInfo { name: string; kind: 'image' | 'font' | 'audio' | 'other'; embedded: boolean; hosted: boolean; given: boolean }
export interface RiveFileInfo { artboards: RiveArtboardInfo[]; assets: RiveAssetInfo[] }

// [name, nested artboard path or null, value]
export type WireSet = [string, string | null, number | boolean];
export type WireFire = [string, string | null];
export type WireText = [string, string | null, string];
export interface WireStep { set?: WireSet[]; fire?: WireFire[] }

export function engine(init: (options: object) => Promise<any>, config: EngineConfig): void {
  const socket = new WebSocket(config.socket);
  socket.binaryType = 'arraybuffer';
  const encoder = new TextEncoder(), decoder = new TextDecoder();

  // ---- answering ----
  let out = new Uint8Array(1 << 16);
  // sends a reply: its header, then `bytes` bytes that `fill` writes straight into the message
  const reply = (header: Record<string, unknown>, bytes = 0, fill?: (into: Uint8Array) => void) => {
    const text = encoder.encode(JSON.stringify({ ...header, bytes })), total = 4 + text.length + bytes;
    if (out.length < total) out = new Uint8Array(total + (total >> 3));
    new DataView(out.buffer).setUint32(0, text.length, true);
    out.set(text, 4);
    if (fill) fill(out.subarray(4 + text.length, total));
    socket.send(out.subarray(0, total));
  };

  // ---- pictures being decoded ----
  // A file's images are decoded by the browser after the file has loaded, and a frame drawn before they are done
  // would lack them. Every decode the runtime starts is counted here, and a load is answered only once none is left.
  const pending = new Set<Promise<unknown>>();
  const track = (made: Promise<unknown>) => { pending.add(made); made.then(() => pending.delete(made), () => pending.delete(made)); };
  const page = globalThis as any;
  const NativeImage = page.Image;
  page.Image = function Image(this: unknown, ...args: unknown[]) {
    const image = new NativeImage(...args);
    track(new Promise(done => { image.addEventListener('load', done); image.addEventListener('error', done); }));
    return image;
  };
  const nativeBitmap = page.createImageBitmap.bind(page);
  page.createImageBitmap = (...args: unknown[]) => { const made = nativeBitmap(...args); track(made.catch(() => undefined)); return made; };
  const settle = async () => {
    for (let round = 0; round < 100; round++) {
      await new Promise(done => setTimeout(done, 0));
      if (!pending.size) return;
      await Promise.all([...pending]);
    }
  };

  // ---- files and players ----
  let rive: any;
  const files = new Map<number, any>();
  interface Player {
    file: any; artboardIndex: number; animationIndices: number[]; machineIndex: number;
    artboard?: any; animations: any[]; machine?: any;
    inputs: Map<string, any>; texts: Map<string, string>; layout: string;
  }
  const players = new Map<number, Player>();

  const LOOPS: LoopKind[] = ['oneShot', 'loop', 'pingPong'];
  const KINDS: Record<number, InputKind> = { 56: 'number', 59: 'boolean', 58: 'trigger' };

  function describe(file: any, assets: RiveAssetInfo[]): RiveFileInfo {
    const artboards: RiveArtboardInfo[] = [];
    for (let a = 0; a < file.artboardCount(); a++) {
      const artboard = file.artboardByIndex(a), bounds = artboard.bounds;
      const animations: RiveAnimationInfo[] = [], stateMachines: RiveStateMachineInfo[] = [];
      for (let i = 0; i < artboard.animationCount(); i++) {
        const animation = artboard.animationByIndex(i), fps = animation.fps || 60;
        // (with a work area, only that stretch of the timeline plays)
        const area = animation.enableWorkArea && animation.workEnd > animation.workStart;
        const frames = area ? animation.workEnd - animation.workStart : animation.duration;
        animations.push({ name: animation.name, fps, duration: frames / fps, loop: LOOPS[animation.loopValue] ?? 'oneShot', start: area ? animation.workStart / fps : 0 });
      }
      for (let i = 0; i < artboard.stateMachineCount(); i++) {
        const machine = new rive.StateMachineInstance(artboard.stateMachineByIndex(i), artboard), inputs: RiveStateMachineInfo['inputs'] = [];
        for (let k = 0; k < machine.inputCount(); k++) { const input = machine.input(k); inputs.push({ name: input.name, kind: KINDS[input.type] ?? 'number' }); }
        stateMachines.push({ name: artboard.stateMachineByIndex(i).name, inputs });
        machine.delete();
      }
      artboards.push({ name: artboard.name, width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY, animations, stateMachines });
      artboard.delete();
    }
    return { artboards, assets };
  }

  // Makes the player's artboard and its animations or state machine afresh: its state as at time 0
  function build(player: Player): void {
    free(player);
    const artboard = player.artboard = player.file.artboardByIndex(player.artboardIndex);
    player.animations = player.animationIndices.map(index => new rive.LinearAnimationInstance(artboard.animationByIndex(index), artboard));
    if (player.machineIndex >= 0) {
      player.machine = new rive.StateMachineInstance(artboard.stateMachineByIndex(player.machineIndex), artboard);
      for (let k = 0; k < player.machine.inputCount(); k++) { const input = typed(player.machine.input(k)); player.inputs.set(`\u0000${input.name}`, input); }
    }
  }
  function free(player: Player): void {
    for (const animation of player.animations) animation.delete();
    player.machine?.delete();
    player.artboard?.delete();
    player.animations = [];
    player.machine = undefined;
    player.artboard = undefined;
    player.inputs.clear();
    player.texts.clear();
    player.layout = '';
  }
  // (an input as it comes is of no kind: its value can be set, or it fired, only once it is cast to its own)
  const typed = (input: any) => (input.type === 58 ? input.asTrigger() : input.type === 59 ? input.asBool() : input.asNumber());
  function input(player: Player, name: string, path: string | null): any {
    const key = `${path ?? ''}\u0000${name}`;
    let found = player.inputs.get(key);
    if (!found && path !== null) { found = player.artboard.inputByPath(name, path); if (found) player.inputs.set(key, (found = typed(found))); }
    if (!found) throw new Error(`the state machine has no input '${path ? `${path}/` : ''}${name}'`);
    return found;
  }
  function setTexts(player: Player, texts: WireText[]): boolean {
    let changed = false;
    for (const [name, path, value] of texts) {
      const key = `${path ?? ''}\u0000${name}`;
      if (player.texts.get(key) === value) continue;
      const run = path === null ? player.artboard.textRun(name) : player.artboard.textByPath(name, path);
      if (!run) throw new Error(`the artboard has no text run '${path ? `${path}/` : ''}${name}'`);
      run.text = value;
      player.texts.set(key, value);
      changed = true;
    }
    return changed;
  }

  // ---- drawing ----
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  let renderer: any;

  async function handle(header: Record<string, any>, payload: Uint8Array | undefined): Promise<void> {
    switch (header.op) {
      case 'load': {
        // (the assets the file names and Node was given, by name, one after another in the payload after the file)
        const given = new Map<string, Uint8Array>(), assets: RiveAssetInfo[] = [];
        let at = header.size as number;
        for (const asset of header.assets as { name: string; bytes: number }[]) { given.set(asset.name, payload!.slice(at, at + asset.bytes)); at += asset.bytes; }
        const loader = new rive.CustomFileAssetLoader({
          loadContents(asset: any, embedded: Uint8Array) {
            const bytes = given.get(asset.name) ?? given.get(asset.uniqueFilename);
            assets.push({ name: asset.name, kind: asset.isImage ? 'image' : asset.isFont ? 'font' : asset.isAudio ? 'audio' : 'other', embedded: !!embedded?.length, hosted: !!asset.cdnUuid, given: !!bytes });
            if (!bytes) return false;
            asset.decode(bytes);
            return true;
          }
        });
        const file = await rive.load(payload!.slice(0, header.size), loader, !!header.cdn);
        if (!file) throw new Error('it is not a Rive file, or one made by a newer Rive than this runtime reads');
        files.set(header.file, file);
        await settle();
        reply({ id: header.id, ok: true, info: describe(file, assets) });
        return;
      }
      case 'player': {
        const player: Player = { file: files.get(header.file), artboardIndex: header.artboard, animationIndices: header.animations, machineIndex: header.machine, animations: [], inputs: new Map(), texts: new Map(), layout: '' };
        build(player);
        players.set(header.player, player);
        reply({ id: header.id, ok: true });
        return;
      }
      case 'reset': build(players.get(header.player)!); reply({ id: header.id, ok: true }); return;
      case 'advance': {
        const player = players.get(header.player)!;
        for (const step of header.steps as (WireStep & { dt: number })[]) {
          for (const [name, path, value] of step.set ?? []) input(player, name, path).value = value;
          for (const [name, path] of step.fire ?? []) input(player, name, path).fire();
          player.machine.advanceAndApply(step.dt);
        }
        reply({ id: header.id, ok: true });
        return;
      }
      case 'pose': {
        const player = players.get(header.player)!;
        (header.animations as [number, number][]).forEach(([time, mix], i) => { const animation = player.animations[i]; animation.time = time; animation.apply(mix); });
        player.artboard.advance(0);
        reply({ id: header.id, ok: true });
        return;
      }
      case 'draw': {
        const player = players.get(header.player)!, { width, height } = header;
        let changed = setTexts(player, header.texts ?? []);
        const layout = header.layout ? header.layout.join('x') : '';
        if (layout !== player.layout) {
          if (header.layout) { player.artboard.width = header.layout[0]; player.artboard.height = header.layout[1]; } else player.artboard.resetArtboardSize();
          player.layout = layout;
          changed = true;
        }
        // (a text or size changed: laid out again, without moving anything on in time)
        if (changed) player.artboard.advance(0);
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
        renderer ??= new rive.CanvasRenderer(canvas);
        renderer.beginFrame(true);
        renderer.save();
        renderer.transform(...(header.matrix as number[]));
        player.artboard.draw(renderer);
        renderer.restore();
        rive.resolveAnimationFrame();
        reply({ id: header.id, ok: true }, width * height * 4, into => into.set(context.getImageData(0, 0, width, height).data));
        return;
      }
      case 'forget': {
        const player = players.get(header.player);
        if (player) { free(player); players.delete(header.player); }
        reply({ id: header.id, ok: true });
        return;
      }
      case 'unload': { files.get(header.file)?.unref?.(); files.delete(header.file); reply({ id: header.id, ok: true }); return; }
      default: throw new Error(`unknown request '${header.op}'`);
    }
  }

  let chain: Promise<void> = Promise.resolve();
  socket.onmessage = event => {
    const bytes = new Uint8Array(event.data as ArrayBuffer), length = new DataView(bytes.buffer).getUint32(0, true);
    const header = JSON.parse(decoder.decode(bytes.subarray(4, 4 + length))), payload = header.bytes ? bytes.subarray(4 + length, 4 + length + header.bytes) : undefined;
    chain = chain.then(() => handle(header, payload)).catch(error => reply({ id: header.id, ok: false, error: String(error?.message ?? error) }));
  };
  socket.onopen = async () => {
    try {
      rive = await init({ locateFile: () => config.wasm });
      reply({ id: 0, ok: true });
    } catch (error) {
      reply({ id: 0, ok: false, error: String((error as Error)?.message ?? error) });
    }
  };
}
