// The script of a frame that edits one value with an input of a script (input.ts). `code` is the source of the module that exports
// it under `name`, as CommonJS: its types stripped and its imports calls to `require`. It runs whole, as it does where the video
// is drawn, with a stand-in for all of the engine but defineInput, since nothing is drawn here.
// The host runs it in a frame sandboxed with `allow-scripts` alone, and connects to that as mountParameterEditor does. It may give
// `look` (CSS variables) and `picture` in the context. Besides `change` the frame says `failed` (with a message and a line of the
// source), and `save` and `close` for the keys that do so in an editor.
export const inputScript = (code: string, name: string) => `((run, name, lines) => {${runtime}})((require, module, exports) => { ${code}
}, ${JSON.stringify(name)}, ${code.split('\n').length});
//# sourceURL=input.js`;

// The same as a document for mountParameterEditor
export const inputDocument = (code: string, name: string) => `<body style="margin:0"><script>${inputScript(code, name).replace(/<(?=\/script|!--|script)/gi, '\\x3c')}</script>`;

// (on one line, so that the lines of a failure are those of the source)
const runtime = `
  addEventListener('message', function connect(event) {
    if (event.source !== parent || event.data?.type !== 'tenvideo:connect' || !event.ports[0]) return;
    removeEventListener('message', connect);
    const port = event.ports[0];
    let revision = -1, pending = false, waiting, last, shows, begun = false;
    const fail = (error, at) => {
      const line = at ?? Number(String(error?.stack ?? '').match(/input\\.js:(\\d+)/)?.[1]);
      port.postMessage({ type: 'failed', message: String(error?.message || error).slice(0, 500), ...(line >= 1 && line <= lines && { line }) });
    };
    const attempt = what => { try { what(); } catch (error) { fail(error); } };
    addEventListener('error', ({ error, message, lineno }) => fail(error ?? message, lineno || undefined));
    addEventListener('unhandledrejection', ({ reason }) => fail(reason));
    addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key === 's') { event.preventDefault(); port.postMessage({ type: 'save' }); }
      else if (event.key === 'Escape' && !event.defaultPrevented) port.postMessage({ type: 'close' });
    });
    const send = value => { pending = true; port.postMessage({ type: 'change', revision, value }); };
    const change = value => { if (pending) waiting = { value }; else send(value); };
    const anything = new Proxy(function () {}, {
      get: (_, key) => key === Symbol.iterator ? () => [][Symbol.iterator]() : key === Symbol.toPrimitive ? () => 0 : typeof key === 'symbol' || key === 'then' ? undefined : anything,
      apply: () => anything, construct: () => anything
    });
    const engine = new Proxy({ __esModule: true, defineInput: (input, mount) => ({ input, mount }) }, { get: (known, key) => key in known ? known[key] : anything });
    function begin() {
      const module = { exports: {} };
      run(() => engine, module, module.exports);
      const input = module.exports[name];
      if (typeof input?.mount !== 'function') throw new Error('There is no input called ' + name + ' in this script.');
      shows = input.mount({ body: document.body, change });
    }
    const show = () => { if (typeof shows === 'function') attempt(() => shows(last)); };
    port.onmessage = ({ data }) => {
      if (data?.type !== 'state' && data?.type !== 'invalid') return;
      revision = data.revision;
      pending = false;
      if (data.type === 'state') {
        const { value, parameter, context } = data;
        last = { value, parameter, ...(context?.picture && { picture: context.picture }) };
        for (const [name, given] of Object.entries(context?.look ?? {})) document.documentElement.style.setProperty('--' + name, String(given));
      }
      if (!begun) { begun = true; attempt(begin); }
      if (waiting) { const { value } = waiting; waiting = undefined; send(value); return; }
      show();
    };
  });
`.replace(/\n\s*/g, ' ');
