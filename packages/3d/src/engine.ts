// The engine: what runs in the page. It is handed three.js and builds scenes from descriptions, sets them to a
// frame's state, draws them and sends the pixels back. It is one function with no imports of its own, because it
// is sent to the page as text (see runner.ts); what it needs of three.js's add-ons it imports there, when a scene
// first needs them.
import type { ModelInfo, WireGeometry, WireLight, WireMaterial, WireNode, WireScene, WireState, WireTexture } from './wire.ts';

export interface EngineConfig { socket: string; base: string }

export function engine(THREE: any, config: EngineConfig): void {
  const socket = new WebSocket(config.socket);
  socket.binaryType = 'arraybuffer';
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  // (import() by another name: written as itself, the compiler wraps it in a helper of its own, which the page has not got)
  const load = new Function('from', 'return import(from)') as (from: string) => Promise<any>;
  // one of three.js's add-ons, by its path under examples/jsm (the page's import map knows where that is)
  const addon = (path: string): Promise<any> => load(`three/addons/${path}`);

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

  // ---- the renderer ----
  const canvas = new OffscreenCanvas(16, 16);
  let renderer: any, pmrem: any, studio: any, anisotropy = 1;
  const TONES: Record<string, number> = { none: THREE.NoToneMapping, neutral: THREE.NeutralToneMapping, aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, cineon: THREE.CineonToneMapping, reinhard: THREE.ReinhardToneMapping };
  const rad = Math.PI / 180;

  // ---- pictures sent from Node, by key ----
  interface Picture { data: Uint8Array; width: number; height: number; textures: any[] }
  const pictures = new Map<string, Picture>();
  const picture = (key: string): Picture => {
    let found = pictures.get(key);
    if (!found) pictures.set(key, (found = { data: new Uint8Array([255, 255, 255, 255]), width: 1, height: 1, textures: [] }));
    return found;
  };

  interface Built {
    scene: any; camera: any; ortho: any;
    nodes: Map<string, any>;
    materials: Map<string, any>;                  // by node id, and for a model's replaced ones by `${node id}:${name}`
    lights: Map<string, any>;
    models: Map<string, { mixer: any; actions: any[]; materials: any[] }>;
    customs: Map<string, { update?: (props: unknown, time: number) => void }>;
    loading: Promise<unknown>[];
    environment: any;
    infos: Record<string, ModelInfo>;
  }
  const scenes = new Map<number, Built>();

  // ---- textures ----
  const COLOUR = new Set(['map', 'emissiveMap', 'sheenColorMap', 'specularColorMap']);
  // `upright`: for a shape of three.js's own, whose pictures have their first row at the top; a model's have it at the bottom
  function texture(ref: WireTexture, slot: string, upright: boolean, built: Built): any {
    let made: any;
    if (ref.file) {
      made = new THREE.Texture();
      built.loading.push(new THREE.ImageBitmapLoader().setOptions({ imageOrientation: upright ? 'flipY' : 'none', premultiplyAlpha: 'none' }).loadAsync(ref.file).then((bitmap: any) => { made.image = bitmap; made.needsUpdate = true; }));
      made.flipY = false;
      if (ref.repeat) made.repeat.set(ref.repeat[0], ref.repeat[1]);
    } else {
      const from = picture(ref.key!);
      made = new THREE.DataTexture(from.data, from.width, from.height);
      // (its rows come top first; a shape of three.js's own wants them bottom first, so it reads them upside down)
      const [rx, ry] = ref.repeat ?? [1, 1];
      if (upright) { made.repeat.set(rx, -ry); made.offset.set(0, ry); } else made.repeat.set(rx, ry);
      made.needsUpdate = true;
      from.textures.push(made);
    }
    made.colorSpace = COLOUR.has(slot) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    made.wrapS = made.wrapT = ref.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    made.generateMipmaps = true;
    made.minFilter = THREE.LinearMipmapLinearFilter;
    made.magFilter = THREE.LinearFilter;
    made.anisotropy = anisotropy;
    return made;
  }

  // ---- materials ----
  const COLOURS = new Set(['color', 'emissive', 'sheenColor', 'specularColor', 'attenuationColor']);
  function setMaterial(material: any, props: Record<string, number | string | boolean> | undefined, opacity = 1): void {
    const base = material.userData.base ?? (material.userData.base = { opacity: material.opacity, transparent: material.transparent });
    let own = base.opacity;
    if (props) for (const key in props) {
      const value = props[key];
      if (key === 'opacity') own = value as number;
      else if (COLOURS.has(key)) material[key]?.set?.(value);
      else if (key in material) material[key] = value;
    }
    const alpha = own * opacity, clear = base.transparent || alpha < 1;
    material.opacity = alpha;
    if (material.transparent !== clear) { material.transparent = clear; material.needsUpdate = true; }
  }
  function makeMaterial(spec: WireMaterial, upright: boolean, built: Built): any {
    const made = spec.kind === 'unlit' ? new THREE.MeshBasicMaterial() : spec.kind === 'shadow' ? new THREE.ShadowMaterial() : spec.kind === 'normal' ? new THREE.MeshNormalMaterial()
      : spec.kind === 'physical' ? new THREE.MeshPhysicalMaterial() : new THREE.MeshStandardMaterial();
    made.side = spec.side === 'double' ? THREE.DoubleSide : spec.side === 'back' ? THREE.BackSide : THREE.FrontSide;
    if ('flatShading' in made) made.flatShading = spec.flat;
    if ('wireframe' in made) made.wireframe = spec.wireframe;
    made.transparent = spec.transparent || spec.kind === 'shadow';
    // (a picture shown unlit is shown as it is: a screen's colours are not the scene's to grade)
    if (spec.kind === 'unlit') made.toneMapped = false;
    for (const slot in spec.maps) if (slot in made) made[slot] = texture(spec.maps[slot], slot, upright, built);
    setMaterial(made, spec.props);
    return made;
  }

  // ---- shapes ----
  async function makeGeometry(spec: WireGeometry): Promise<any> {
    switch (spec.kind) {
      case 'box': {
        if (spec.radius > 0) { const { RoundedBoxGeometry } = await addon('geometries/RoundedBoxGeometry.js'); return new RoundedBoxGeometry(spec.size[0], spec.size[1], spec.size[2], 6, spec.radius); }
        return new THREE.BoxGeometry(spec.size[0], spec.size[1], spec.size[2]);
      }
      case 'sphere': return new THREE.SphereGeometry(spec.radius, spec.segments, Math.max(8, Math.round(spec.segments / 2)));
      case 'cylinder': return new THREE.CylinderGeometry(spec.top, spec.bottom, spec.height, spec.segments, 1, spec.open);
      case 'torus': return new THREE.TorusGeometry(spec.radius, spec.tube, Math.max(8, Math.round(spec.segments / 2)), spec.segments);
      case 'plane': return new THREE.PlaneGeometry(spec.size[0], spec.size[1]);
      case 'extrude': {
        const ring = (flat: number[]) => { const points = []; for (let i = 0; i < flat.length; i += 2) points.push(new THREE.Vector2(flat[i], flat[i + 1])); return points; };
        const shapes = spec.shapes.map(shape => { const made = new THREE.Shape(ring(shape.outer)); made.holes = shape.holes.map(hole => new THREE.Path(ring(hole))); return made; });
        let made = new THREE.ExtrudeGeometry(shapes, { depth: Math.max(1e-6, spec.depth - spec.bevel * 2), curveSegments: 1, bevelEnabled: spec.bevel > 0, bevelThickness: spec.bevel, bevelSize: spec.bevel, bevelOffset: -spec.bevel, bevelSegments: spec.bevelSegments });
        // (its middle at the origin front to back; then round what was a curve and keep what was a corner)
        made.translate(0, 0, -(spec.depth - spec.bevel * 2) / 2);
        if (spec.smooth > 0) { const { toCreasedNormals } = await addon('utils/BufferGeometryUtils.js'); made = toCreasedNormals(made, spec.smooth * rad); }
        return made;
      }
    }
  }

  // ---- models ----
  let gltfLoader: Promise<any> | undefined;
  const gltf = () => gltfLoader ??= (async () => {
    const [{ GLTFLoader }, { DRACOLoader }, { KTX2Loader }, { MeshoptDecoder }] = await Promise.all([addon('loaders/GLTFLoader.js'), addon('loaders/DRACOLoader.js'), addon('loaders/KTX2Loader.js'), addon('libs/meshopt_decoder.module.js')]);
    // (the decoders for packed models are three.js's own files, fetched only by a model that is packed that way)
    return new GLTFLoader()
      .setDRACOLoader(new DRACOLoader().setDecoderPath(`${config.base}three/examples/jsm/libs/draco/gltf/`))
      .setKTX2Loader(new KTX2Loader().setTranscoderPath(`${config.base}three/examples/jsm/libs/basis/`).detectSupport(renderer))
      .setMeshoptDecoder(MeshoptDecoder);
  })();
  const plain = () => new THREE.MeshStandardMaterial({ color: 0xb9bec7, roughness: 0.55, metalness: 0.05 });
  async function loadModel(spec: WireNode, built: Built): Promise<any> {
    let root: any, clips: any[] = [];
    const format = spec.format!, url = spec.url!;
    if (format === 'gltf' || format === 'glb') { const loaded = await (await gltf()).loadAsync(url); root = loaded.scene; clips = loaded.animations ?? []; }
    else if (format === 'obj') { const { OBJLoader } = await addon('loaders/OBJLoader.js'); root = await new OBJLoader().loadAsync(url); root.traverse((item: any) => { if (item.isMesh) item.material = plain(); }); }
    else if (format === 'stl') { const { STLLoader } = await addon('loaders/STLLoader.js'); root = new THREE.Mesh(await new STLLoader().loadAsync(url), plain()); }
    else if (format === 'ply') {
      const { PLYLoader } = await addon('loaders/PLYLoader.js'), shape = await new PLYLoader().loadAsync(url), material = plain();
      if (!shape.getAttribute('normal')) shape.computeVertexNormals();
      if (shape.getAttribute('color')) { material.vertexColors = true; material.color.set(0xffffff); }
      root = new THREE.Mesh(shape, material);
    } else if (format === 'fbx') { const { FBXLoader } = await addon('loaders/FBXLoader.js'); root = await new FBXLoader().loadAsync(url); clips = root.animations ?? []; }
    else throw new Error(`models of the kind .${format} are not read (there are: gltf, glb, obj, stl, ply, fbx)`);

    // its materials become its own (so that fading it, or replacing one, changes nothing else), and some are replaced
    const materials: any[] = [], names = new Set<string>(), meshes: string[] = [], overrides = spec.overrides ?? {};
    root.traverse((item: any) => {
      if (!item.isMesh) return;
      item.castShadow = spec.cast; item.receiveShadow = spec.receive;
      if (item.name) meshes.push(item.name);
      const swap = (material: any) => {
        if (material?.name) names.add(material.name);
        const wanted = overrides[material?.name] ? material.name : overrides[item.name] ? item.name : undefined;
        if (wanted !== undefined) {
          const key = `${spec.id}:${wanted}`;
          let made = built.materials.get(key);
          if (!made) built.materials.set(key, (made = makeMaterial(overrides[wanted], false, built)));
          return made;
        }
        const own = material.clone();
        materials.push(own);
        return own;
      };
      item.material = Array.isArray(item.material) ? item.material.map(swap) : swap(item.material);
    });
    for (const name in overrides) if (!names.has(name) && !meshes.includes(name)) throw new Error(`the model ${decodeURIComponent(url.split('/').pop()!)} has no material or mesh called '${name}'. Its materials: ${[...names].join(', ') || 'none named'}. Its meshes: ${meshes.join(', ') || 'none named'}`);

    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3()), middle = box.getCenter(new THREE.Vector3());
    const inner = new THREE.Group(), holder = new THREE.Group();
    inner.add(root);
    holder.add(inner);
    const k = spec.fit ? spec.fit / (Math.max(size.x, size.y, size.z) || 1) : 1;
    inner.scale.setScalar(k);
    if (spec.fit || spec.center || spec.ground) {
      inner.position.set(spec.fit || spec.center ? -middle.x * k : 0, spec.ground ? -box.min.y * k : spec.fit || spec.center ? -middle.y * k : 0, spec.fit || spec.center ? -middle.z * k : 0);
    }
    const mixer = new THREE.AnimationMixer(root);
    built.models.set(spec.id, { mixer, actions: clips.map(clip => mixer.clipAction(clip)), materials });
    built.infos[spec.id] = { clips: clips.map(clip => ({ name: clip.name, duration: clip.duration })), materials: [...names], meshes, size: [size.x, size.y, size.z], center: [middle.x, middle.y, middle.z] };
    return holder;
  }

  // ---- building a scene ----
  async function build(spec: WireNode, built: Built): Promise<any> {
    let made: any;
    if (spec.kind === 'group') { made = new THREE.Group(); for (const child of spec.children ?? []) made.add(await build(child, built)); }
    else if (spec.kind === 'model') made = await loadModel(spec, built);
    else if (spec.kind === 'custom') {
      const module = await load(spec.url!), create = module.default ?? module.create;
      if (typeof create !== 'function') throw new Error(`${spec.url} must export a function (as its default, or called create) that makes the object`);
      const result = await create({ THREE, addon, renderer });
      made = result?.isObject3D ? result : result?.object;
      if (!made?.isObject3D) throw new Error(`${spec.url}: the function must return a three.js object, or { object, update }`);
      built.customs.set(spec.id, { update: result?.isObject3D ? undefined : result.update });
      made.traverse((item: any) => { if (item.isMesh) { item.castShadow = spec.cast; item.receiveShadow = spec.receive; } });
      const holder = new THREE.Group();
      holder.add(made);
      made = holder;
    } else {
      const material = makeMaterial(spec.material!, true, built);
      built.materials.set(spec.id, material);
      made = new THREE.Mesh(await makeGeometry(spec.geometry!), material);
      made.castShadow = spec.cast && spec.material!.kind !== 'shadow';
      made.receiveShadow = spec.receive;
    }
    made.name = spec.name;
    built.nodes.set(spec.id, made);
    return made;
  }
  function makeLight(spec: WireLight, built: Built): any {
    const made = spec.kind === 'ambient' ? new THREE.AmbientLight() : spec.kind === 'hemisphere' ? new THREE.HemisphereLight() : spec.kind === 'sun' ? new THREE.DirectionalLight()
      : spec.kind === 'point' ? new THREE.PointLight() : new THREE.SpotLight();
    if (made.target) built.scene.add(made.target);
    if (spec.shadow && made.shadow) {
      made.castShadow = true;
      made.shadow.mapSize.set(spec.shadow.size, spec.shadow.size);
      made.shadow.bias = spec.shadow.bias;
      made.shadow.normalBias = spec.shadow.normalBias;
      made.shadow.radius = spec.shadow.radius;
      if (spec.kind === 'sun') { const area = spec.shadow.area, eye = made.shadow.camera; eye.left = -area; eye.right = area; eye.top = area; eye.bottom = -area; eye.near = 0.1; eye.far = area * 8; eye.updateProjectionMatrix(); }
    }
    made.userData.area = spec.shadow?.area ?? 10;
    return made;
  }
  async function create(id: number, spec: WireScene): Promise<Record<string, ModelInfo>> {
    const built: Built = {
      scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), ortho: new THREE.OrthographicCamera(), nodes: new Map(), materials: new Map(), lights: new Map(), models: new Map(), customs: new Map(),
      loading: [], environment: null, infos: {}
    };
    scenes.set(id, built);
    for (const node of spec.nodes) built.scene.add(await build(node, built));
    for (const light of spec.lights) { const made = makeLight(light, built); built.lights.set(light.id, made); built.scene.add(made); }
    if (spec.environment) {
      if (spec.environment.kind === 'studio') {
        // (made once, for every scene that asks for it: it is the same room, and making it is slow without a GPU)
        if (!studio) { const { RoomEnvironment } = await addon('environments/RoomEnvironment.js'); studio = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; }
        built.environment = studio;
      } else {
        const exr = spec.environment.format === 'exr', loader = exr ? new (await addon('loaders/EXRLoader.js')).EXRLoader() : new (await addon('loaders/HDRLoader.js')).HDRLoader();
        built.environment = await loader.loadAsync(spec.environment.url);
        built.environment.mapping = THREE.EquirectangularReflectionMapping;
      }
      built.scene.environment = built.environment;
    }
    await Promise.all(built.loading);
    return built.infos;
  }

  // ---- a frame ----
  let raw = new Uint8Array(0), sized = '';
  function draw(id: number, width: number, height: number, state: WireState, shadows: WireScene['shadows']): { clear: boolean } {
    const built = scenes.get(id);
    if (!built) throw new Error(`there is no scene ${id}`);
    if (sized !== `${width}x${height}`) { renderer.setSize(width, height, false); sized = `${width}x${height}`; }
    for (const key in state.nodes) {
      const node = built.nodes.get(key), now = state.nodes[key];
      if (!node) continue;
      node.position.set(now.p[0], now.p[1], now.p[2]);
      node.rotation.set(now.r[0] * rad, now.r[1] * rad, now.r[2] * rad);
      node.scale.set(now.s[0], now.s[1], now.s[2]);
      node.visible = now.v && now.o > 0;
      const material = built.materials.get(key);
      if (material) setMaterial(material, now.m, now.o);
      const model = built.models.get(key);
      if (model) {
        for (const own of model.materials) setMaterial(own, undefined, now.o);
        for (const name in now.mm ?? {}) { const replaced = built.materials.get(`${key}:${name}`); if (replaced) setMaterial(replaced, now.mm![name], now.o); }
        const playing = new Map<number, { time: number; weight: number }>();
        for (const item of now.a ?? []) playing.set(item.clip, item);
        model.actions.forEach((action: any, index: number) => {
          const item = playing.get(index);
          if (!item) { if (action.isRunning()) action.stop(); return; }
          action.enabled = true;
          action.setLoop(THREE.LoopRepeat, Infinity);
          action.setEffectiveTimeScale(1);
          action.setEffectiveWeight(item.weight);
          if (!action.isRunning()) action.play();
          action.time = item.time;
        });
        model.mixer.update(0);
      }
      built.customs.get(key)?.update?.(now.props ?? {}, state.time);
    }
    for (const key in state.lights) {
      const light = built.lights.get(key), now = state.lights[key];
      if (!light) continue;
      light.color.set(now.color);
      light.intensity = now.intensity;
      if (now.ground !== undefined && light.groundColor) light.groundColor.set(now.ground);
      if (now.position) {
        if (light.isDirectionalLight) {
          // (it is a direction: the lamp is put far enough back along it to see everything its shadows cover)
          const target = now.target ?? [0, 0, 0], length = Math.hypot(now.position[0], now.position[1], now.position[2]) || 1, back = light.userData.area * 4;
          light.position.set(target[0] + (now.position[0] / length) * back, target[1] + (now.position[1] / length) * back, target[2] + (now.position[2] / length) * back);
        } else light.position.set(now.position[0], now.position[1], now.position[2]);
      }
      if (now.target && light.target) light.target.position.set(now.target[0], now.target[1], now.target[2]);
      if (now.distance !== undefined && 'distance' in light) light.distance = now.distance;
      if (now.decay !== undefined && 'decay' in light) light.decay = now.decay;
      if (now.angle !== undefined && 'angle' in light) light.angle = now.angle * rad;
      if (now.penumbra !== undefined && 'penumbra' in light) light.penumbra = now.penumbra;
    }
    const eye = state.camera, camera = eye.kind === 'orthographic' ? built.ortho : built.camera;
    if (eye.kind === 'orthographic') { const half = eye.height / 2, wide = (half * width) / height; camera.left = -wide; camera.right = wide; camera.top = half; camera.bottom = -half; }
    else { camera.fov = eye.fov; camera.aspect = width / height; }
    camera.near = eye.near; camera.far = eye.far;
    camera.up.set(eye.up[0], eye.up[1], eye.up[2]);
    camera.position.set(eye.position[0], eye.position[1], eye.position[2]);
    camera.lookAt(eye.target[0], eye.target[1], eye.target[2]);
    camera.updateProjectionMatrix();

    const scene = built.scene, clear = state.background === null;
    scene.background = clear ? null : state.background === 'environment' ? built.environment : (scene.background?.isColor ? scene.background.set(state.background) : new THREE.Color(state.background!));
    scene.backgroundBlurriness = state.backgroundBlur;
    scene.environmentIntensity = state.environmentIntensity;
    scene.backgroundIntensity = state.environmentIntensity;
    scene.environmentRotation.set(0, state.environmentRotation * rad, 0);
    scene.backgroundRotation.set(0, state.environmentRotation * rad, 0);
    if (!state.fog) scene.fog = null;
    else if (state.fog.density > 0) scene.fog = Object.assign(scene.fog?.isFogExp2 ? scene.fog : new THREE.FogExp2(0, 0), { density: state.fog.density });
    else scene.fog = Object.assign(scene.fog?.isFog ? scene.fog : new THREE.Fog(0, 1, 2), { near: state.fog.near, far: state.fog.far });
    if (scene.fog) scene.fog.color.set(state.fog!.color);
    renderer.shadowMap.enabled = shadows !== false;
    renderer.shadowMap.type = shadows === 'hard' ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    renderer.toneMapping = TONES[state.tone] ?? THREE.NoToneMapping;
    renderer.toneMappingExposure = state.exposure;
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, camera);
    return { clear };
  }
  // the picture just drawn, into `into`: top row first, its colours not multiplied by its alpha
  function read(width: number, height: number, clear: boolean, into: Uint8Array): void {
    const gl = renderer.getContext(), row = width * 4;
    if (raw.length < row * height) raw = new Uint8Array(row * height);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    for (let y = 0; y < height; y++) into.set(raw.subarray((height - 1 - y) * row, (height - y) * row), y * row);
    if (!clear) return;
    for (let i = 3; i < into.length; i += 4) {
      const alpha = into[i];
      if (alpha === 255 || alpha === 0) continue;
      const k = 255 / alpha;
      into[i - 3] = Math.min(255, into[i - 3] * k + 0.5); into[i - 2] = Math.min(255, into[i - 2] * k + 0.5); into[i - 1] = Math.min(255, into[i - 1] * k + 0.5);
    }
  }
  function dispose(id: number): void {
    const built = scenes.get(id);
    if (!built) return;
    scenes.delete(id);
    const textures = new Set<any>();
    built.scene.traverse((item: any) => {
      item.geometry?.dispose?.();
      for (const material of Array.isArray(item.material) ? item.material : item.material ? [item.material] : []) {
        for (const key in material) if (material[key]?.isTexture) textures.add(material[key]);
        material.dispose?.();
      }
    });
    for (const made of textures) { made.dispose(); for (const from of pictures.values()) { const at = from.textures.indexOf(made); if (at >= 0) from.textures.splice(at, 1); } }
    if (built.environment !== studio) built.environment?.dispose?.();
  }

  // ---- messages ----
  async function handle(header: Record<string, any>, payload: Uint8Array | undefined): Promise<void> {
    switch (header.op) {
      case 'create': reply({ id: header.id, ok: true, models: await create(header.scene, header.spec) }); return;
      case 'picture': {
        const from = picture(header.key), same = from.width === header.width && from.height === header.height;
        from.data = new Uint8Array(payload!);
        from.width = header.width; from.height = header.height;
        for (const made of from.textures) { if (!same) made.dispose(); made.image = { data: from.data, width: from.width, height: from.height }; made.needsUpdate = true; }
        reply({ id: header.id, ok: true });
        return;
      }
      case 'forget': { for (const key of [...pictures.keys()]) if (key.startsWith(header.prefix)) pictures.delete(key); reply({ id: header.id, ok: true }); return; }
      case 'render': {
        const { clear } = draw(header.scene, header.width, header.height, header.state, header.shadows);
        reply({ id: header.id, ok: true, width: header.width, height: header.height }, header.width * header.height * 4, into => read(header.width, header.height, clear, into));
        return;
      }
      case 'dispose': dispose(header.scene); reply({ id: header.id, ok: true }); return;
      default: throw new Error(`unknown request '${header.op}'`);
    }
  }
  let chain: Promise<void> = Promise.resolve();
  socket.onmessage = event => {
    const bytes = new Uint8Array(event.data as ArrayBuffer), length = new DataView(bytes.buffer).getUint32(0, true);
    const header = JSON.parse(decoder.decode(bytes.subarray(4, 4 + length))), payload = header.bytes ? bytes.subarray(4 + length, 4 + length + header.bytes) : undefined;
    chain = chain.then(() => handle(header, payload)).catch(error => reply({ id: header.id, ok: false, error: String(error?.message ?? error) }));
  };
  socket.onopen = () => {
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(1);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      pmrem = new THREE.PMREMGenerator(renderer);
      anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      const gl = renderer.getContext(), names = gl.getExtension('WEBGL_debug_renderer_info');
      reply({ id: 0, ok: true, three: THREE.REVISION, renderer: names ? gl.getParameter(names.UNMASKED_RENDERER_WEBGL) : '', maxTexture: renderer.capabilities.maxTextureSize });
    } catch (error) {
      reply({ id: 0, ok: false, error: String((error as Error)?.message ?? error) });
    }
  };
}
