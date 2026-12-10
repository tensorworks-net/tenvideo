// Mouse (or, on a phone, touch) and keyboard, sent through CDP with timestamps on the page's virtual clock, so `event.timeStamp` agrees
// with performance.now() in the page (the app measures pointer speed and press lengths from timeStamps).
//
// Chromium maps a CDP timestamp (seconds since the epoch) to the renderer's clock through the wall clock, with
// an offset that can drift (WSL steps its wall clock). Each frame the runtime reports the last input event's
// timeStamp; the difference from the time intended corrects the offset for the next event.
//
// Touch (a phone scene): Chromium turns touches into taps and long presses with timers of its own that run on real
// time, while a frame takes far longer to draw than its 1/fps, so a finger held down across frames would become a
// long press. A tap is therefore sent whole as the finger lifts (touchStart and touchEnd together), however long
// it is drawn held; a drag or a hold (`press(…, { hold: true })`) goes down at once, and Chromium's long-press
// context menu is kept from the page (chromium.ts).
import type { CDPSession, Page } from 'playwright';
import type { CursorState } from './page/runtime.ts';

export interface Point { x: number; y: number }
const modifierBits = { Alt: 1, Control: 2, Meta: 4, Shift: 8 } as const;
type Modifier = keyof typeof modifierBits;

interface KeyDef { key: string; code: string; keyCode: number; text?: string; shift?: boolean }
const special: Record<string, KeyDef> = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 }
};
const punctuation: Record<string, [code: string, keyCode: number, shifted: string]> = {
  '-': ['Minus', 189, '_'], '=': ['Equal', 187, '+'], ',': ['Comma', 188, '<'], '.': ['Period', 190, '>'], '/': ['Slash', 191, '?'],
  ';': ['Semicolon', 186, ':'], "'": ['Quote', 222, '"'], '[': ['BracketLeft', 219, '{'], ']': ['BracketRight', 221, '}'],
  '\\': ['Backslash', 220, '|'], '`': ['Backquote', 192, '~']
};
const shiftedDigits = ')!@#$%^&*(';

// the key a US keyboard types `char` with, or null (typed as text instead: emoji, accents)
function keyFor(char: string): KeyDef | null {
  if (char === ' ') return special.Space;
  if (char === '\n') return special.Enter;
  if (/^[a-z]$/.test(char)) return { key: char, code: `Key${char.toUpperCase()}`, keyCode: char.toUpperCase().charCodeAt(0), text: char };
  if (/^[A-Z]$/.test(char)) return { key: char, code: `Key${char}`, keyCode: char.charCodeAt(0), text: char, shift: true };
  if (/^[0-9]$/.test(char)) return { key: char, code: `Digit${char}`, keyCode: char.charCodeAt(0), text: char };
  const digit = shiftedDigits.indexOf(char);
  if (digit >= 0) return { key: char, code: `Digit${digit}`, keyCode: 48 + digit, text: char, shift: true };
  for (const [plain, [code, keyCode, shifted]] of Object.entries(punctuation)) {
    if (char === plain) return { key: char, code, keyCode, text: char };
    if (char === shifted) return { key: char, code, keyCode, text: char, shift: true };
  }
  return null;
}

export class Input {
  readonly cdp: CDPSession;
  readonly page: Page;
  readonly virtualNow: () => number;
  position: Point = { x: 0, y: 0 };
  down = false;
  visible = true;
  private pressed = false;   // a press began since the last frame (draws a ring)
  private origin = 0;        // the page's performance.timeOrigin
  private offset = 0;        // ms the renderer adds to a CDP timestamp, as last measured
  private intended = NaN;    // the virtual time the last event was meant to carry
  private lastStamp = -1;
  private drag: { data: unknown; entered: boolean } | null = null;
  readonly touch: boolean;   // a phone: touches, not a mouse
  private touching = false;  // the touch has been sent down (a tap's waits for the lift)
  dirty = false;             // something was sent since the last frame (the recorder waits for the page to settle)
  heavy = false;             // …and it was a press or a key, whose effects may need the server

  constructor(cdp: CDPSession, page: Page, virtualNow: () => number, { touch = false }: { touch?: boolean } = {}) {
    this.touch = touch;
    this.cdp = cdp;
    this.page = page;
    this.virtualNow = virtualNow;
    cdp.on('Input.dragIntercepted', ({ data }) => { this.drag = { data, entered: false }; });
  }

  async start(at: Point) {
    this.origin = await this.page.evaluate(() => performance.timeOrigin);
    this.position = at;
    // (a first event measures the offset: on a phone a Shift pressed and let go, since a mouse moved onto the page
    // would stay there, hovering, and a finger's taps never take its hover from it)
    if (this.touch) {
      const shift = { key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16 };
      await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...shift, modifiers: modifierBits.Shift });
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...shift, modifiers: 0 });
    } else await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, button: 'none', buttons: 0 });
    const { inputStamp } = await this.page.evaluate(() => window.__rec!.status());
    this.observe(inputStamp);
  }

  // the frame's report of the last input timeStamp the page saw: correct the offset by how far it was off
  observe(stamp: number) {
    if (stamp !== this.lastStamp && Number.isFinite(this.intended)) this.offset += stamp - this.intended;
    this.lastStamp = stamp;
  }

  cursor(): CursorState {
    const state = { ...this.position, down: this.down, press: this.pressed, visible: this.visible, touch: this.touch };
    this.pressed = false;
    return state;
  }

  // whether the pointer shows in the frame: a finger only while it touches
  get shown() { return this.visible && (!this.touch || this.down); }

  private async send(method: 'Input.dispatchMouseEvent' | 'Input.dispatchKeyEvent' | 'Input.insertText' | 'Input.dispatchDragEvent' | 'Input.dispatchTouchEvent', params: Record<string, unknown>) {
    const virtual = this.virtualNow();
    this.intended = virtual;
    const timestamp = (this.origin + virtual - this.offset) / 1000;
    this.dirty = true;
    await this.cdp.send(method as any, method === 'Input.insertText' || method === 'Input.dispatchDragEvent' ? params : { ...params, timestamp });
  }

  private touchAt = () => [{ x: this.position.x, y: this.position.y, radiusX: 11, radiusY: 11, force: 1, id: 0 }];
  private async touchDown() {
    if (this.touching) return;
    this.touching = true;
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: this.touchAt() });
  }

  async move(x: number, y: number) {
    this.position = { x, y };
    if (this.touch) {
      // (a finger in the air touches nothing; one that moves is a drag, down from where it pressed)
      if (!this.down) return;
      await this.touchDown();
      await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: this.touchAt() });
      return;
    }
    if (this.drag) {
      await this.send('Input.dispatchDragEvent', { type: this.drag.entered ? 'dragOver' : 'dragEnter', x, y, data: this.drag.data });
      this.drag.entered = true;
      return;
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: this.down ? 'left' : 'none', buttons: this.down ? 1 : 0 });
  }

  // `hold`: on a phone, the finger goes down now (a press held still, or a drag), not as it lifts (a tap)
  async press(clickCount = 1, { hold = false }: { hold?: boolean } = {}) {
    this.down = true;
    this.pressed = true;
    this.heavy = true;
    if (this.touch) { if (hold) await this.touchDown(); return; }
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...this.position, button: 'left', buttons: 1, clickCount });
  }

  async release(clickCount = 1) {
    this.down = false;
    this.heavy = true;
    if (this.touch) {
      // (a tap: down and up together)
      await this.touchDown();
      this.touching = false;
      await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return;
    }
    if (this.drag) {
      const { data } = this.drag;
      this.drag = null;
      await this.send('Input.dispatchDragEvent', { type: 'drop', ...this.position, data });
      await this.cdp.send('Input.setInterceptDrags', { enabled: false });
      return;
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...this.position, button: 'left', buttons: 0, clickCount });
  }

  // HTML drag and drop (draggable="true"): Chromium hands the drag to the recorder, which then moves it
  async interceptDrags(on: boolean) { await this.cdp.send('Input.setInterceptDrags', { enabled: on }); }

  async wheel(deltaX: number, deltaY: number) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...this.position, deltaX, deltaY, button: 'none', buttons: 0 });
  }

  // one character, as the key that types it (or as text when no key does)
  async typeChar(char: string) {
    this.heavy = true;
    const def = keyFor(char);
    if (!def) { await this.send('Input.insertText', { text: char }); return; }
    const modifiers = def.shift ? modifierBits.Shift : 0;
    const base = { key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, nativeVirtualKeyCode: def.keyCode, modifiers };
    await this.send('Input.dispatchKeyEvent', { type: def.text ? 'keyDown' : 'rawKeyDown', ...base, text: def.text, unmodifiedText: def.text?.toLowerCase() });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  // a key or a chord: 'Enter', 'Escape', 'Control+a', 'Meta+Shift+z'
  async key(chord: string) {
    this.heavy = true;
    const parts = chord.split('+');
    const name = parts.pop()!;
    const mods = parts as Modifier[];
    const modifiers = mods.reduce((bits, mod) => bits | (modifierBits[mod] ?? 0), 0);
    const def = special[name] ?? keyFor(name);
    if (!def) throw new Error(`no key "${name}"`);
    for (const mod of mods) await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: mod, code: `${mod}Left`, windowsVirtualKeyCode: { Alt: 18, Control: 17, Meta: 91, Shift: 16 }[mod], modifiers });
    const withText = def.text && !(modifiers & (modifierBits.Control | modifierBits.Meta));
    const base = { key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, nativeVirtualKeyCode: def.keyCode, modifiers };
    await this.send('Input.dispatchKeyEvent', { type: withText ? 'keyDown' : 'rawKeyDown', ...base, ...(withText ? { text: def.text, unmodifiedText: def.text } : {}) });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    for (const mod of mods.reverse()) await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: mod, code: `${mod}Left`, windowsVirtualKeyCode: { Alt: 18, Control: 17, Meta: 91, Shift: 16 }[mod], modifiers: 0 });
  }
}
