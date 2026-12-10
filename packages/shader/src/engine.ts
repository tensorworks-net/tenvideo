// The part that runs in Chromium: a worker with a WebGL2 context that compiles programs, keeps textures and
// buffers, and renders what it is asked to. It is one function with nothing outside it, because it is sent to
// the browser as text (`engine.toString()`): it may not use anything this file imports.
//
// Messages, both ways: [header length, 4 bytes][header, JSON][pixels, if they travel in the message]. Pixels go
// through a file both sides have open when there is one (about a millisecond for a 1080p picture; through the
// socket it is nearer a hundred), RGBA, 8 bits, not premultiplied, the top row first.
export interface EngineConfig { socket: string; marker: string }

export interface UniformInfo { name: string; type: string; size: number }
export type Filter = 'nearest' | 'linear' | 'mipmap';
export type Wrap = 'clamp' | 'repeat' | 'mirror';

// One draw: a program over the whole of a target. Without `target` it draws the picture that is read back.
export interface PassRequest {
  program: number;
  target?: string;               // a buffer, by key: made at first use, kept between renders
  width?: number;                // the buffer's size. Default: the picture's
  height?: number;
  float?: boolean;               // 32-bit float channels (Shadertoy's buffers). Default false
  filter?: Filter;
  wrap?: Wrap;
  uniforms: Record<string, number | number[]>;
  // what each sampler reads: an uploaded texture, or a buffer as it stood before this pass (so a pass that
  // reads its own target gets the frame before)
  samplers: Record<string, { texture?: string; buffer?: string }>;
}

export function engine(config: EngineConfig): void {
  type Header = Record<string, any>;
  interface Side { texture: WebGLTexture; framebuffer: WebGLFramebuffer }
  interface Target { width: number; height: number; float: boolean; front: Side; back: Side }
  // (a file opened for reading and writing in place, which only workers may do: not in TypeScript's page types)
  interface SyncFile { read(buffer: Uint8Array, options?: { at?: number }): number; write(buffer: Uint8Array, options?: { at?: number }): number; truncate(size: number): void; getSize(): number; flush(): void }
  interface Uniform { name: string; type: string; count: number; kind: string; size: number; location: WebGLUniformLocation }

  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const socket = new WebSocket(config.socket);
  socket.binaryType = 'arraybuffer';
  let file: SyncFile | undefined;

  const reply = (header: Header, payload?: Uint8Array) => {
    let inline: Uint8Array | undefined;
    if (payload) {
      header.bytes = payload.length;
      if (file && header.via !== 'inline') { file.write(payload, { at: 0 }); header.via = 'file'; }
      else { header.via = 'inline'; inline = payload; }
    }
    const text = encoder.encode(JSON.stringify(header));
    const message = new Uint8Array(4 + text.length + (inline ? inline.length : 0));
    new DataView(message.buffer).setUint32(0, text.length, true);
    message.set(text, 4);
    if (inline) message.set(inline, 4 + text.length);
    socket.send(message);
  };

  const slots: Record<string, Uint8Array> = {};
  const scratch = (slot: string, length: number) => (slots[slot]?.length === length ? slots[slot] : (slots[slot] = new Uint8Array(length)));

  const gl = new OffscreenCanvas(1, 1).getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' }) as WebGL2RenderingContext | null;
  const programs = new Map<number, { handle: WebGLProgram; uniforms: Uniform[] }>();
  const textures = new Map<string, { handle: WebGLTexture; width: number; height: number }>();
  const buffers = new Map<string, Target>();
  let output: (Side & { width: number; height: number }) | undefined;
  let blank: WebGLTexture | undefined;
  let floats = false, smoothFloats = false;

  const TYPES: Record<number, [name: string, count: number, kind: string]> = {};
  if (gl) {
    floats = !!gl.getExtension('EXT_color_buffer_float');
    smoothFloats = !!gl.getExtension('OES_texture_float_linear');
    const define = (type: number, name: string, count: number, kind: string) => { TYPES[type] = [name, count, kind]; };
    define(gl.FLOAT, 'float', 1, 'f'); define(gl.FLOAT_VEC2, 'vec2', 2, 'f'); define(gl.FLOAT_VEC3, 'vec3', 3, 'f'); define(gl.FLOAT_VEC4, 'vec4', 4, 'f');
    define(gl.INT, 'int', 1, 'i'); define(gl.INT_VEC2, 'ivec2', 2, 'i'); define(gl.INT_VEC3, 'ivec3', 3, 'i'); define(gl.INT_VEC4, 'ivec4', 4, 'i');
    define(gl.BOOL, 'bool', 1, 'i'); define(gl.BOOL_VEC2, 'bvec2', 2, 'i'); define(gl.BOOL_VEC3, 'bvec3', 3, 'i'); define(gl.BOOL_VEC4, 'bvec4', 4, 'i');
    define(gl.UNSIGNED_INT, 'uint', 1, 'u'); define(gl.UNSIGNED_INT_VEC2, 'uvec2', 2, 'u'); define(gl.UNSIGNED_INT_VEC3, 'uvec3', 3, 'u'); define(gl.UNSIGNED_INT_VEC4, 'uvec4', 4, 'u');
    define(gl.FLOAT_MAT2, 'mat2', 4, 'm'); define(gl.FLOAT_MAT3, 'mat3', 9, 'm'); define(gl.FLOAT_MAT4, 'mat4', 16, 'm');
    define(gl.SAMPLER_2D, 'sampler2D', 1, 's'); define(gl.SAMPLER_CUBE, 'samplerCube', 1, '?'); define(gl.SAMPLER_3D, 'sampler3D', 1, '?'); define(gl.SAMPLER_2D_ARRAY, 'sampler2DArray', 1, '?');
    // (one triangle that covers the target, at attribute 0 of every program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    blank = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, blank);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  const sampling = (g: WebGL2RenderingContext, filter: Filter | undefined, wrap: Wrap | undefined) => {
    const near = filter === 'nearest';
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, near ? g.NEAREST : filter === 'mipmap' ? g.LINEAR_MIPMAP_LINEAR : g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, near ? g.NEAREST : g.LINEAR);
    const mode = wrap === 'repeat' ? g.REPEAT : wrap === 'mirror' ? g.MIRRORED_REPEAT : g.CLAMP_TO_EDGE;
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, mode);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, mode);
  };

  const side = (g: WebGL2RenderingContext, width: number, height: number, float: boolean, filter?: Filter, wrap?: Wrap): Side => {
    const texture = g.createTexture()!;
    g.bindTexture(g.TEXTURE_2D, texture);
    if (float) g.texImage2D(g.TEXTURE_2D, 0, g.RGBA32F, width, height, 0, g.RGBA, g.FLOAT, null);
    else g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, width, height, 0, g.RGBA, g.UNSIGNED_BYTE, null);
    sampling(g, float && !smoothFloats ? 'nearest' : filter === 'mipmap' ? 'linear' : filter, wrap);
    const framebuffer = g.createFramebuffer()!;
    g.bindFramebuffer(g.FRAMEBUFFER, framebuffer);
    g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, texture, 0);
    if (g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) throw new Error(`a ${width}×${height} ${float ? 'float ' : ''}buffer could not be made`);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    return { texture, framebuffer };
  };
  const drop = (g: WebGL2RenderingContext, target: { texture: WebGLTexture; framebuffer: WebGLFramebuffer }) => { g.deleteTexture(target.texture); g.deleteFramebuffer(target.framebuffer); };

  const handle = (g: WebGL2RenderingContext, header: Header, payload: Uint8Array | undefined) => {
    const { id, op } = header;

    if (op === 'room') {
      // (the file made at least this long, so that what Node writes into it is there for this side to read)
      if (file && file.getSize() < header.room) file.truncate(header.room);
      reply({ id, ok: true });

    } else if (op === 'compile') {
      const build = (type: number, stage: string, source: string) => {
        const shader = g.createShader(type)!;
        g.shaderSource(shader, source);
        g.compileShader(shader);
        if (g.getShaderParameter(shader, g.COMPILE_STATUS)) return shader;
        const log = g.getShaderInfoLog(shader) ?? '';
        g.deleteShader(shader);
        throw { stage, log };
      };
      let handleOf: WebGLProgram | undefined;
      try {
        const vertex = build(g.VERTEX_SHADER, 'vertex', header.vertex), fragment = build(g.FRAGMENT_SHADER, 'fragment', header.fragment);
        const program = (handleOf = g.createProgram()!);
        g.attachShader(program, vertex);
        g.attachShader(program, fragment);
        g.bindAttribLocation(program, 0, 'fw_corner');
        g.linkProgram(program);
        g.deleteShader(vertex);
        g.deleteShader(fragment);
        if (!g.getProgramParameter(program, g.LINK_STATUS)) throw { stage: 'link', log: g.getProgramInfoLog(program) ?? '' };
        const uniforms: Uniform[] = [];
        const count = g.getProgramParameter(program, g.ACTIVE_UNIFORMS) as number;
        for (let i = 0; i < count; i++) {
          const info = g.getActiveUniform(program, i)!, location = g.getUniformLocation(program, info.name);
          const known = TYPES[info.type] ?? [`type 0x${info.type.toString(16)}`, 1, '?'];
          if (location) uniforms.push({ name: info.name.replace(/\[0\]$/, ''), type: known[0], count: known[1], kind: known[2], size: info.size, location });
        }
        programs.set(header.program, { handle: program, uniforms });
        reply({ id, ok: true, uniforms: uniforms.map(({ name, type, size }) => ({ name, type, size })) });
      } catch (error) {
        if (handleOf) g.deleteProgram(handleOf);
        const failed = error as { stage?: string; log?: string };
        if (!failed.stage) throw error;
        reply({ id, ok: false, stage: failed.stage, log: failed.log });
      }

    } else if (op === 'texture') {
      if (!payload || payload.length !== header.width * header.height * 4) throw new Error(`texture ${header.key}: ${payload ? payload.length : 0} bytes for ${header.width}×${header.height}`);
      let texture = textures.get(header.key);
      if (!texture) textures.set(header.key, (texture = { handle: g.createTexture()!, width: 0, height: 0 }));
      g.bindTexture(g.TEXTURE_2D, texture.handle);
      // (the first row given is the top one; in GL the first row is the bottom, where y is 0)
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !!header.premultiply);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, header.width, header.height, 0, g.RGBA, g.UNSIGNED_BYTE, payload);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      sampling(g, header.filter, header.wrap);
      if (header.filter === 'mipmap') g.generateMipmap(g.TEXTURE_2D);
      texture.width = header.width;
      texture.height = header.height;
      reply({ id, ok: true });

    } else if (op === 'render') {
      const width = header.width as number, height = header.height as number;
      for (const pass of header.passes as PassRequest[]) {
        const program = programs.get(pass.program);
        if (!program) throw new Error(`no program ${pass.program}`);
        let target: Target | undefined;
        if (pass.target) {
          const w = pass.width ?? width, h = pass.height ?? height, float = (pass.float ?? false) && floats;
          target = buffers.get(pass.target);
          if (target && (target.width !== w || target.height !== h || target.float !== float)) { drop(g, target.front); drop(g, target.back); target = undefined; }
          if (!target) buffers.set(pass.target, (target = { width: w, height: h, float, front: side(g, w, h, float, pass.filter, pass.wrap), back: side(g, w, h, float, pass.filter, pass.wrap) }));
          g.bindFramebuffer(g.FRAMEBUFFER, target.back.framebuffer);
          g.viewport(0, 0, w, h);
        } else {
          if (output && (output.width !== width || output.height !== height)) { drop(g, output); output = undefined; }
          if (!output) output = { ...side(g, width, height, false), width, height };
          g.bindFramebuffer(g.FRAMEBUFFER, output.framebuffer);
          g.viewport(0, 0, width, height);
        }
        g.useProgram(program.handle);
        let unit = 0;
        for (const uniform of program.uniforms) {
          if (uniform.kind === 's') {
            const from = pass.samplers[uniform.name];
            const texture = from?.texture ? textures.get(from.texture)?.handle : from?.buffer ? buffers.get(from.buffer)?.front.texture : undefined;
            g.activeTexture(g.TEXTURE0 + unit);
            g.bindTexture(g.TEXTURE_2D, texture ?? blank!);
            g.uniform1i(uniform.location, unit++);
            continue;
          }
          const given = pass.uniforms[uniform.name];
          if (given === undefined) continue;
          const value = typeof given === 'number' ? [given] : given, { location, count, kind } = uniform;
          if (kind === 'f') { if (count === 1) g.uniform1fv(location, value); else if (count === 2) g.uniform2fv(location, value); else if (count === 3) g.uniform3fv(location, value); else g.uniform4fv(location, value); }
          else if (kind === 'i') { if (count === 1) g.uniform1iv(location, value); else if (count === 2) g.uniform2iv(location, value); else if (count === 3) g.uniform3iv(location, value); else g.uniform4iv(location, value); }
          else if (kind === 'u') { if (count === 1) g.uniform1uiv(location, value); else if (count === 2) g.uniform2uiv(location, value); else if (count === 3) g.uniform3uiv(location, value); else g.uniform4uiv(location, value); }
          else if (kind === 'm') { if (count === 4) g.uniformMatrix2fv(location, false, value); else if (count === 9) g.uniformMatrix3fv(location, false, value); else g.uniformMatrix4fv(location, false, value); }
        }
        g.drawArrays(g.TRIANGLES, 0, 3);
        if (target) { const drawn = target.back; target.back = target.front; target.front = drawn; }
      }
      if (header.read === false || !output) { reply({ id, ok: true }); return; }
      g.bindFramebuffer(g.FRAMEBUFFER, output.framebuffer);
      const raw = scratch('raw', width * height * 4), pixels = scratch('pixels', width * height * 4), row = width * 4;
      g.readPixels(0, 0, width, height, g.RGBA, g.UNSIGNED_BYTE, raw);
      for (let y = 0; y < height; y++) pixels.set(raw.subarray((height - 1 - y) * row, (height - y) * row), y * row);
      reply({ id, ok: true, width, height, via: header.reply }, pixels);

    } else if (op === 'forget') {
      // (everything an instance made, by the beginning of its keys; `buffers` alone starts its buffers over)
      const prefix = header.prefix as string;
      for (const [key, target] of buffers) if (key.startsWith(prefix)) { drop(g, target.front); drop(g, target.back); buffers.delete(key); }
      if (!header.buffers) for (const [key, texture] of textures) if (key.startsWith(prefix)) { g.deleteTexture(texture.handle); textures.delete(key); }
      reply({ id, ok: true });

    } else throw new Error(`unknown request "${op}"`);
  };

  socket.onmessage = event => {
    const data = new Uint8Array(event.data as ArrayBuffer);
    const length = new DataView(data.buffer).getUint32(0, true);
    const header = JSON.parse(decoder.decode(data.subarray(4, 4 + length))) as Header;
    try {
      let payload: Uint8Array | undefined;
      if (header.bytes) {
        if (header.via === 'file' && file) { payload = scratch('in', header.bytes); file.read(payload, { at: 0 }); }
        else payload = data.subarray(4 + length, 4 + length + header.bytes);
      }
      if (!gl) throw new Error('no WebGL2 context');
      handle(gl, header, payload);
    } catch (error) {
      reply({ id: header.id, ok: false, error: String((error as Error)?.message ?? error) });
    }
  };

  const open = new Promise<void>(resolve => { socket.onopen = () => resolve(); });
  // the file both sides will use: made in this origin's private file system, and found from outside by its first bytes
  const shared = (async () => {
    try {
      const root = await navigator.storage.getDirectory();
      const made = await (await root.getFileHandle('pixels.bin', { create: true }) as unknown as { createSyncAccessHandle(): Promise<SyncFile> }).createSyncAccessHandle();
      made.truncate(0);
      made.write(encoder.encode(config.marker), { at: 0 });
      made.flush();
      file = made;
    } catch { file = undefined; }
  })();
  void Promise.all([open, shared]).then(() => {
    const debug = gl?.getExtension('WEBGL_debug_renderer_info');
    reply({
      id: 0, ok: !!gl, error: gl ? undefined : 'this Chromium has no WebGL2',
      renderer: gl ? String(debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : '',
      maxTexture: gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 0, floats, file: !!file
    });
  });
}
