// The pointer drawn into the page (headless Chromium draws none): an arrow, a hand over what can be pressed, an
// I-beam over text fields, a ring where a press lands. It is vector, so it stays sharp at any device scale or
// camera zoom, and it ignores the pointer itself (pointer-events: none). The recorder moves it each frame
// (runtime.ts advance → __recCursor.update) to where it sent the mouse; its animations run on the virtual clock.
// On a phone it is a fingertip instead: a soft disc while the finger touches, nothing while it doesn't (as a
// phone's own "show touches" draws), with the same ring at each tap.
// An HTML drag (draggable="true") gets a lifted copy of what is dragged under the pointer, as a desktop browser
// draws its drag image: headless Chromium draws none, and the recorder takes the drag over (Input.setInterceptDrags).
// All of it lives in a manual popover, so it is drawn in the top layer, over the app's own popovers and modal
// dialogs (which no z-index can cover), and it is raised again whenever one of those opens after it.
// Serialized into the page: refers to nothing outside itself. Its drawings come from the core's cursorShapes
// (chromium.ts passes them in as SVG), so a recording's pointer and a cursor() layer look the same.
import type { CursorState } from './runtime.ts';

export interface PointerShapes { arrow: string; hand: string; text: string }

export function installCursor(shapes: PointerShapes): void {
  if (window.top !== window || window.__recCursor) return;
  let layer: HTMLDivElement | null = null;
  let root: HTMLDivElement | null = null;
  let over = new WeakSet<Element>();
  let kind = 'arrow';
  let at = { x: -100, y: -100 };
  let ghost: { el: HTMLElement; dx: number; dy: number } | null = null;
  const build = () => {
    if (root || !document.body) return root;
    const style = document.createElement('style');
    style.dataset.recorder = '';
    style.textContent = `
      #rec-layer { position: fixed; inset: 0; width: auto; height: auto; margin: 0; padding: 0; border: 0; background: transparent; color: inherit; overflow: visible; pointer-events: none; }
      #rec-layer::backdrop { display: none; }
      #rec-cursor { position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 2147483647; pointer-events: none; will-change: transform; contain: layout style; }
      #rec-cursor svg { position: absolute; display: none; overflow: visible; filter: drop-shadow(0 1px 1.5px rgba(0,0,0,.28)) drop-shadow(0 3px 6px rgba(0,0,0,.18)); transform-origin: 0 0; transition: transform 90ms ease-out; }
      #rec-cursor[data-kind=arrow] .arrow, #rec-cursor[data-kind=hand] .hand, #rec-cursor[data-kind=text] .text { display: block; }
      #rec-cursor[data-down] svg { transform: scale(.9); }
      #rec-cursor[hidden] { display: none; }
      #rec-cursor .touch { position: absolute; display: none; left: -21px; top: -21px; width: 42px; height: 42px; border-radius: 50%; box-sizing: border-box;
        background: rgba(255,255,255,.55); border: 1.5px solid rgba(20,24,33,.32); box-shadow: 0 2px 10px rgba(20,24,33,.28);
        opacity: 0; }
      #rec-cursor[data-kind=touch] .touch { display: block; }
      #rec-cursor[data-kind=touch][data-down] .touch { opacity: 1; }
      .rec-drag { position: fixed; left: 0; top: 0; margin: 0; z-index: 2147483646; pointer-events: none; list-style: none; box-sizing: border-box; will-change: transform; }
      .rec-drag > * { opacity: .94; transform: rotate(1.6deg) scale(1.02); box-shadow: 0 14px 30px rgba(20,24,33,.22), 0 3px 8px rgba(20,24,33,.12); }
      .rec-ring { position: fixed; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%; pointer-events: none; z-index: 2147483646;
        background: radial-gradient(circle, rgba(37,99,235,.22) 0 55%, rgba(37,99,235,0) 70%); border: 2px solid rgba(37,99,235,.55);
        animation: rec-ring 480ms cubic-bezier(.16,.84,.32,1) forwards; }
      @keyframes rec-ring { from { transform: scale(.3); opacity: 1; } to { transform: scale(1.15); opacity: 0; } }`;
    document.head.append(style);
    layer = document.createElement('div');
    layer.id = 'rec-layer';
    layer.popover = 'manual';
    layer.setAttribute('aria-hidden', 'true');
    root = document.createElement('div');
    root.id = 'rec-cursor';
    root.dataset.kind = kind;
    root.setAttribute('aria-hidden', 'true');
    // (hot spots: the arrow's tip, the hand's fingertip, the I-beam's middle, each at the element's 0,0)
    root.innerHTML = `${shapes.arrow}${shapes.hand}${shapes.text}
      <div class="touch"></div>`;
    layer.append(root);
    document.body.append(layer);
    return root;
  };
  // on top of the top layer: shown again (so last, so drawn over them) when a popover or modal dialog opened since
  const raise = () => {
    if (!layer) return;
    const open = [...document.querySelectorAll(':popover-open, dialog:modal, :fullscreen')].filter(el => el !== layer);
    const shown = layer.matches(':popover-open');
    if (shown && open.every(el => over.has(el))) return;
    try { if (shown) layer.hidePopover(); layer.showPopover(); } catch { /* (not connected yet) */ }
    over = new WeakSet(open);
  };
  // what the page's own cursor would be there
  const kindAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return 'arrow';
    const cursor = getComputedStyle(el).cursor;
    if (cursor === 'pointer') return 'hand';
    if (cursor === 'text' || cursor === 'vertical-text') return 'text';
    if (cursor === 'auto') {
      if (el.closest('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]):not([type=color]), textarea, [contenteditable]:not([contenteditable=false])')) return 'text';
      if (el.closest('a[href]')) return 'hand';
    }
    return 'arrow';
  };
  // (after the page's own dragstart handlers: a drag the page refused draws nothing)
  addEventListener('dragstart', event => {
    const source = event.target instanceof Element ? event.target.closest<HTMLElement>('[draggable="true"]') : null;
    if (!source || event.defaultPrevented || !document.body) return;
    ghost?.el.remove();
    const rect = source.getBoundingClientRect();
    const copy = source.cloneNode(true) as HTMLElement;
    for (const node of [copy, ...copy.querySelectorAll<HTMLElement>('*')]) { node.removeAttribute('id'); for (const name of [...node.getAttributeNames()]) if (name.startsWith('data-') || name.startsWith('aria-')) node.removeAttribute(name); }
    copy.removeAttribute('draggable');
    copy.style.margin = '0';
    const el = document.createElement('div');
    el.className = 'rec-drag';
    el.setAttribute('aria-hidden', 'true');
    el.style.width = `${rect.width}px`;
    el.append(copy);
    (layer ?? document.body).append(el);
    ghost = { el, dx: at.x - rect.left, dy: at.y - rect.top };
    el.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
  });
  const drop = () => { ghost?.el.remove(); ghost = null; };
  addEventListener('drop', drop, true);
  addEventListener('dragend', drop, true);
  window.__recCursor = {
    update(state: CursorState) {
      const el = build();
      if (!el) return;
      raise();
      at = { x: state.x, y: state.y };
      if (ghost) ghost.el.style.transform = `translate(${state.x - ghost.dx}px, ${state.y - ghost.dy}px)`;
      el.hidden = !state.visible;
      el.style.transform = `translate(${state.x}px, ${state.y}px)`;
      // (the shape stays as it was while the button is held, as a real pointer's does)
      if (state.touch) kind = 'touch';
      else if (!state.down) kind = kindAt(state.x, state.y);
      el.dataset.kind = kind;
      if (state.down) el.dataset.down = ''; else delete el.dataset.down;
      if (state.press && state.visible) {
        const ring = document.createElement('div');
        ring.className = 'rec-ring';
        ring.style.left = `${state.x}px`;
        ring.style.top = `${state.y}px`;
        layer!.append(ring);
        ring.addEventListener('animationend', () => ring.remove());
      }
    }
  };
}
