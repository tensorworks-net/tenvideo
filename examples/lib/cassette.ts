// A video cassette drawn in one line, its reels turning: an opening card.
//
//   import { cassette } from './lib/cassette.ts';
//   layer(cassette({ label: 'HOME MOVIES', caption: 'summer, 1987' }), { duration: 4 })
//
// It is made of parts (the core's `parted`): 'shell', 'label' (an outline: the white strip its name is written on) and
// 'type'. In a sequence with morph() after it, the label turns into the next clip's first hero.
import { easeInOutCubic, easeOutBack, outline, parted } from '@tensorworks-net/tenvideo';
import { print, TAU } from './draw.ts';
import { SLEEVE, type Sleeve } from './sleeves.ts';

export interface CassetteOptions {
  label?: string;          // what is written on the tape
  caption?: string;        // the line beneath it
  ink?: string;            // the line it is drawn in. Default near-white
  muted?: string;          // the caption's colour
  background?: string;
  counter?: boolean;       // a recorder's "PLAY ▶" and running time in the corners. Default true
  spin?: number;           // how fast the reels turn, in radians a second. Default 2.6
  settled?: boolean | string[];
  name?: string;
}

// 854×480 units, like the sleeves
export function cassette({ label = 'BLANK TAPES', caption = '', ink = '#f4f4f5', muted = '#a1a1aa', background = '#08080a', counter = true, spin = 2.6, settled, name = 'cassette' }: CassetteOptions = {}): Sleeve {
  const W = SLEEVE.width, cx = W / 2, cy = 204;
  return Object.assign(parted({
    name, size: SLEEVE, background, settled, heroes: ['label'],
    parts: [
      { name: 'shell', draw(ctx, { time: t, enter }) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        // the shell, then the window
        const shell = 2 * (380 + 216), pane = 2 * (252 + 86);
        ctx.setLineDash([shell, shell]);
        ctx.lineDashOffset = shell * (1 - enter(0, 1.2, easeInOutCubic));
        ctx.beginPath(); ctx.roundRect(cx - 190, cy - 108, 380, 216, 14); ctx.stroke();
        ctx.setLineDash([pane, pane]);
        ctx.lineDashOffset = pane * (1 - enter(0.4, 1, easeInOutCubic));
        ctx.beginPath(); ctx.roundRect(cx - 126, cy - 18, 252, 86, 10); ctx.stroke();
        ctx.setLineDash([]);
        // the reels
        const grown = enter(0.8, 0.5, easeOutBack);
        if (grown > 0) for (const side of [-1, 1]) {
          const x = cx + side * 66, y = cy + 25;
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(x, y, 30 * grown, 0, TAU); ctx.stroke();
          ctx.beginPath(); ctx.arc(x, y, 9 * grown, 0, TAU); ctx.stroke();
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          for (let spoke = 0; spoke < 6; spoke++) {
            const angle = (spoke / 6) * TAU + t * spin;
            ctx.moveTo(x + Math.cos(angle) * 11 * grown, y + Math.sin(angle) * 11 * grown);
            ctx.lineTo(x + Math.cos(angle) * 22 * grown, y + Math.sin(angle) * 22 * grown);
          }
          ctx.stroke();
        }
      } },
      { name: 'label', outlines: ({ enter }) => [outline.box(cx - 150, cy - 88, Math.max(0.01, 300 * enter(1.1, 0.6, easeInOutCubic)), 44, { fill: ink, alpha: enter(1.1, 0.5) })] },
      { name: 'type', draw(ctx, { time: t, enter }) {
        print(ctx, label, cx + 3, cy - 58, { size: 22, spacing: 6, color: background, align: 'center', alpha: enter(1.5, 0.4) });
        print(ctx, caption, cx, 388, { size: 19, weight: 500, color: muted, align: 'center', alpha: enter(1.9, 0.6) });
        // what a video recorder would say
        if (!counter) return;
        const shown = enter(0.2, 0.2), seconds = Math.floor(t);
        print(ctx, 'PLAY', 44, 54, { size: 22, weight: 700, spacing: 2, color: ink, alpha: shown });
        ctx.save();
        ctx.globalAlpha *= shown;
        ctx.fillStyle = ink;
        ctx.beginPath(); ctx.moveTo(116, 37); ctx.lineTo(132, 46); ctx.lineTo(116, 55); ctx.closePath(); ctx.fill();
        ctx.restore();
        print(ctx, `0:${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`, 810, 54, { size: 22, weight: 700, spacing: 2, color: ink, align: 'right', alpha: shown });
      } }
    ]
  }), { design: 'cassette' });
}
