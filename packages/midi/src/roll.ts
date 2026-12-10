// The music, drawn: a piano roll that scrolls past a line marking now. Each note is a bar, as long as it is held
// and as high as it is pitched, coloured by its track; the ones sounding light up.
import { toSize, type SizeLike, type Source } from '@tensorworks-net/tenvideo';
import type { MidiSource, PlayedNote } from './source.ts';

export interface PianoRollOptions {
  name?: string;
  size?: SizeLike;           // Default: the size of what it is placed in
  window?: number;           // seconds of music across its width. Default 8
  playhead?: number;         // where now is, as a fraction of the width from the left. Default 0.3
  colors?: string[];         // one for each track, in turn. Default: eight
  background?: string;       // Default: none, it is transparent
  line?: string | false;     // the colour of the line marking now. Default 'rgba(255, 255, 255, 0.5)'
  offset?: number;           // seconds into its layer at which the music starts. Default 0
  rest?: number;             // how visible the notes not sounding are, 0 to 1. Default 0.4
  glow?: number;             // units of light around the ones that are. Default 14
  radius?: number;           // of the bars' corners, in units. Default 3
  percussion?: boolean;      // drums too, as a strip of ticks along the bottom. Default true
  tracks?: number[];         // only these tracks (numbered from 0). Default: all
}

const PALETTE = ['#60a5fa', '#f472b6', '#fbbf24', '#34d399', '#a78bfa', '#fb923c', '#22d3ee', '#f87171'];

export function pianoRoll(music: MidiSource, { name = 'piano roll', size, window = 8, playhead = 0.3, colors = PALETTE, background, line = 'rgba(255, 255, 255, 0.5)', offset = 0, rest = 0.4, glow = 14, radius = 3, percussion = true, tracks }: PianoRollOptions = {}): Source {
  let notes: PlayedNote[] | undefined, low = 0, high = 0, longest = 0, drums: number[] = [];
  const read = () => {
    if (notes) return notes;
    notes = music.notes().filter(note => (!tracks || tracks.includes(note.track)) && (percussion || !note.percussion));
    const pitched = notes.filter(note => !note.percussion);
    low = Math.min(...pitched.map(note => note.key), 127) - 1;
    high = Math.max(...pitched.map(note => note.key), 0) + 1;
    longest = Math.max(0, ...notes.map(note => note.end - note.start));
    drums = [...new Set(notes.filter(note => note.percussion).map(note => note.key))].sort((a, b) => a - b);
    return notes;
  };
  return {
    kind: 'piano roll', name, size: size ? toSize(size) : undefined,
    draw(ctx, frame) {
      const all = read(), { width, height } = frame.size, now = frame.time - offset;
      if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, width, height); }
      const strip = drums.length ? Math.min(height * 0.16, drums.length * 14) : 0, top = height - strip;
      const row = top / Math.max(1, high - low + 1), from = now - window * playhead, to = now + window * (1 - playhead);
      // (the first note that could still be on screen: they are in the order they start)
      let first = 0, last = all.length;
      while (first < last) { const middle = (first + last) >> 1; if (all[middle].start < from - longest) first = middle + 1; else last = middle; }
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.clip();
      for (let n = first; n < all.length && all[n].start < to; n++) {
        const note = all[n];
        if (note.end < from) continue;
        const x = ((note.start - from) / window) * width, sounding = note.start <= now && now < note.end;
        const h = note.percussion ? Math.max(2, strip / drums.length - 3) : Math.max(2, row - 1.5);
        const w = note.percussion ? Math.max(4, h * 0.6) : Math.max(2, ((note.end - note.start) / window) * width - 1.5);
        const y = note.percussion ? top + (drums.length - 1 - drums.indexOf(note.key)) * (strip / drums.length) + 1.5 : (high - note.key) * row;
        // a drum has no length: it flashes as it is struck and fades over a fifth of a second
        const lit = note.percussion ? Math.max(0, 1 - Math.abs(now - note.start) / 0.2) * (now >= note.start ? 1 : 0) : sounding ? 1 : 0;
        ctx.globalAlpha = (rest + (1 - rest) * lit) * (0.55 + 0.45 * note.velocity);
        ctx.fillStyle = colors[((note.track % colors.length) + colors.length) % colors.length];
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = lit > 0 ? glow * lit * frame.density : 0;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, Math.min(radius, h / 2, w / 2));
        ctx.fill();
      }
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
      if (line) { ctx.fillStyle = line; ctx.fillRect(width * playhead - 1, 0, 2, height); }
      ctx.restore();
    }
  };
}
