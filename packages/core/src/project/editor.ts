// Optional browser adapter. The host owns the editor documents, layout and current project.
// A port is a capability to propose a value for ONE binding. No global message listener on the host.
import type { Json, Parameter, SegmentDefinition, VideoProject } from './model.ts';
import { setParameter } from './validate.ts';
import { check, object } from './values.ts';

export { inputDocument, inputScript } from './frame.ts';

export interface EditorState {
  type: 'state';
  revision: number;
  parameter: Parameter;
  value?: Json;  // undefined when selecting a required value for the first time
  context?: Json;
}

export interface EditorChange {
  type: 'change';
  revision: number;
  value: Json;
}

export interface EditorOptions {
  definitions: readonly SegmentDefinition[];
  documents: ReadonlyMap<string, string>;   // self-contained HTML, by editor id: the host's own, or inputDocument() of a script's
  segment: string;
  parameter: string;
  read(): VideoProject;                     // stable identity until the next edit
  commit(next: VideoProject): void;         // publish synchronously
  context?(): Json;                         // only what the editor needs, e.g. one preview image
  onError?(error: Error): void;
}

export interface ParameterEditor {
  frame: HTMLIFrameElement;
  refresh(): void;  // invalidate queued changes on external edits, undo or a change of context
  close(): void;
}

export function mountParameterEditor(parent: HTMLElement, options: EditorOptions): ParameterEditor {
  const { segment, parameter, definitions } = options;
  // A new segment can still be waiting for its first selection. Validate the entire candidate
  // on commit, so the editor can supply a missing required value without a dummy placeholder.
  function selected(project: VideoProject) {
    for (const track of project.tracks) {
      const item = track.segments.find(s => s.id === segment);
      if (item) return item;
    }
  }
  const script = selected(options.read())?.script;
  const definition = definitions.find(d => d.id === script);
  check(definition && Object.hasOwn(definition.parameters, parameter), 'unknown parameter ' + segment + '.' + parameter);
  const field = definition.parameters[parameter];
  const html = field.editor && options.documents.get(field.editor);
  check(html, 'no registered editor for ' + segment + '.' + parameter);
  const frame = parent.ownerDocument.createElement('iframe');
  frame.title = field.label ?? parameter;
  frame.sandbox.add('allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'";
  frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy + '">' + html;
  const { port1, port2 } = new MessageChannel();
  let revision = 0, connected = false, closed = false;

  function close() {
    closed = true;
    port1.close();
    port2.close();
    frame.remove();
  }
  let snapshot: VideoProject;
  function refresh() {
    if (closed || !connected) return;
    snapshot = options.read();
    const item = selected(snapshot);
    if (!item || item.script !== script) { close(); return; }
    const value = item.values && Object.hasOwn(item.values, parameter) ? item.values[parameter] : field.default;
    port1.postMessage({ type: 'state', revision: ++revision, parameter: field, value, context: options.context?.() } satisfies EditorState);
  }
  port1.onmessage = ({ data }) => {
    if (closed || !object(data) || data.type !== 'change' || data.revision !== revision || !Object.hasOwn(data, 'value')) return;
    // An undo or remote edit can race a change even if the host hasn't called refresh yet.
    if (options.read() !== snapshot) { refresh(); return; }
    let next: VideoProject;
    try {
      next = setParameter(snapshot, definitions, segment, parameter, data.value as Json);
    } catch (error) {
      port1.postMessage({ type: 'invalid', revision });
      options.onError?.(error as Error);
      return;
    }
    options.commit(next);
    refresh();
  };
  frame.onload = () => {
    if (closed || connected || !frame.contentWindow) { close(); return; }
    connected = true;
    // A sandbox without allow-same-origin has an opaque origin. Transfer only to this window.
    frame.contentWindow.postMessage({ type: 'tenvideo:connect', version: 1 }, '*', [port2]);
    refresh();
  };
  parent.append(frame);
  return { frame, refresh, close };
}
