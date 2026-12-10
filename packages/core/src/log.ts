// Loggers: where a render's messages and progress go. The console logger keeps one status line with everything
// that is under way (frames drawn, frames each encoder has taken), rewritten in place on a terminal and printed
// every couple of seconds when its output is a file or a pipe.
//
//   rendering 120/300 (40%) 24.1 fps, 7s left · encoding H.264 (libx264) 118/300
import type { Logger } from './source.ts';

interface Under { done: number; total?: number; began: number }

// "1m 05s", "7s"
const span = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s` : `${Math.ceil(seconds)}s`;

export function consoleLogger({ quiet = false, stream = process.stderr }: { quiet?: boolean; stream?: NodeJS.WriteStream } = {}): Logger & { end(): void } {
  // (what is under way, in the order it began; a message in between starts afresh)
  const under = new Map<string, Under>();
  let open = false, lastPrinted = 0;
  const close = () => {
    if (open) { stream.write('\n'); open = false; }
    under.clear();
  };
  const status = () => [...under].map(([label, { done, total, began }], i) => {
    if (!total) return `${label} ${done}`;
    let text = `${label} ${Math.min(done, total)}/${total} (${Math.floor((Math.min(done, total) / total) * 100)}%)`;
    // (the rate and what is left, for the first thing under way: the one the others follow)
    const seconds = (Date.now() - began) / 1000;
    if (i === 0 && done > 0 && seconds > 1) text += ` ${(done / seconds).toFixed(1)} fps${done < total ? `, ${span(((total - done) * seconds) / done)} left` : ''}`;
    return text;
  }).join(' · ');
  return {
    info(message) { if (quiet) return; close(); stream.write(`${message}\n`); },
    warn(message) { close(); stream.write(`! ${message}\n`); },
    progress(label, done, total) {
      if (quiet) return;
      const entry = under.get(label);
      if (entry) { entry.done = done; entry.total = total; } else under.set(label, { done, total, began: Date.now() });
      if (stream.isTTY) {
        // (rewritten in place, and cleared to the end of the line)
        stream.write(`\r  ${status()}\x1b[K`);
        open = true;
      } else {
        // (not a terminal: a line every couple of seconds, and one when the first thing under way is finished)
        const now = Date.now(), first = under.values().next().value!;
        const finished = label === under.keys().next().value && !!first.total && done >= first.total;
        if (now - lastPrinted > 2000 || finished || under.size === 1 && done === 1) { stream.write(`  ${status()}\n`); lastPrinted = now; }
      }
    },
    end() { if (open) { stream.write('\n'); open = false; } under.clear(); }
  };
}

export const silentLogger: Logger = { info() {}, warn() {}, progress() {} };
