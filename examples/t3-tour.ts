// T3 Code, narrated. The edit follows the recorded voice. No speech engine runs at render time.
// T3_CODE_BIN=/path/to/t3code npm run tenvideo -- render examples/t3-tour.ts -o out/t3-code-tour.mp4
import { fileURLToPath } from 'node:url';
import {
  audio, clipRect, composition, easeInOutCubic, googleFont, group, keyframes, layer, paint,
  type Context2D, type Vec2
} from '@tensorworks-net/tenvideo';
import { windowChrome, type DesktopSource } from '@tensorworks-net/tenvideo-desktop';
import { cues, sfx } from '@tensorworks-net/tenvideo-synth';
import timing from './assets/t3-tour/timing.json' with { type: 'json' };
import { print, progress } from './lib/draw.ts';
import { tourRecording } from './lib/t3.ts';

const { fps, frames, cues: c } = timing;
const duration = frames / fps;
const narration = fileURLToPath(new URL('./assets/t3-tour/narration.wav', import.meta.url));
const font = await googleFont('Inter', { weights: [400, 500, 600, 700, 800] }).catch(() => 'sans-serif');
const colors = ['#5eead4', '#60a5fa', '#a78bfa', '#e879f9', '#fb7185', '#fdba74'];
const stage = { x: 676, y: 188, w: 1152, h: 704 };

// One edit decision per action or hold. Both axes are in frames. A repeated
// source frame gives the viewer time to read without slowing down the cursor.
function edit(take: DesktopSource) {
  const m = Object.fromEntries(Object.entries(take.markers!).map(([key, t]) => [key, Math.round(t * fps)]));
  const track = keyframes<number>([
    [0, m.wide], [c.providers - 1, m.wide], [c.providers, 5],
    [c.project - 19, 5], [c.project - 18, m.project],
    [c.colors + 32, m.open], [c.thread, m.thread - 1],
    [c.prompt - 12, m.thread], [c.request - 8, m.prompt],
    [c.access - 6, m.access - 1], [c.access, m.access],
    [c.access + 46, m.permissions], [c.supervised, m.supervised],
    [c.parallel - 42, m.supervised + 10], [c.parallel - 12, m.workspace - 1],
    [c.parallel + 19, m.workspace], [c.worktree + 14, m.worktree],
    [c.changes - 32, m.worktree + 12], [c.changes - 11, m.changes],
    [c.diff, m.code], [c.diff + 28, m.code + 25], [c.terminal - 7, m.terminal - 1],
    [c.terminal, m.terminal], [c.run - 14, m.terminal + 44],
    [c.result - 4, m.run], [c.close, m.wide], [frames, m.wide]
  ], { ease: 'linear' });
  const info = { fps, duration: frames };
  return Array.from({ length: frames }, (_, i) => Math.round(track(i, info)));
}

// Position and magnification are interpolated together in screen coordinates.
// The title bar and pointer go through the same transform as the app.
const focus = (scale: number, x: number, y: number) =>
  [scale, stage.w / 2 + (720 - x) * scale, stage.h / 2 + (460 - y) * scale] as const;
const wide = focus(0.8, 720, 460);
const camera = keyframes<readonly [number, number, number]>([
  [0, wide], [c.agent - 12, wide], [c.agent + 21, focus(1.78, 578, 292)],
  [c.actions + 25, focus(1.93, 578, 287)],
  [c.actions + 51, focus(2.12, 1167, 218)], [c.actions + 69, focus(2.12, 1167, 218)],
  [c.actions + 95, focus(2.6, 440, 704)], [c.providers - 1, focus(2.6, 440, 704)],
  [c.providers, focus(1.35, 720, 318)], [c.account - 15, focus(1.48, 720, 315)],
  [c.project - 19, focus(1.52, 720, 315)], [c.project - 18, wide],
  [c.project + 3, focus(1.4, 820, 463)], [c.project + 36, focus(1.78, 720, 356)],
  [c.colors + 27, focus(1.86, 720, 350)], [c.colors + 54, focus(1.31, 748, 416)],
  [c.thread, focus(1.46, 748, 416)], [c.context - 12, focus(1.55, 748, 416)],
  [c.context - 11, focus(3.24, 178, 129)], [c.context + 20, focus(3.55, 163, 120)],
  [c.prompt - 18, focus(3.85, 150, 112)], [c.prompt - 17, wide], [c.prompt + 7, focus(1.46, 748, 422)],
  [c.request - 1, focus(3.17, 492, 484)], [c.access - 13, focus(3.26, 492, 484)],
  [c.access + 12, focus(1.46, 751, 421)], [c.access + 48, focus(3.03, 961, 491)],
  [c.supervised + 88, focus(3.18, 963, 486)], [c.parallel - 30, focus(3.18, 963, 486)],
  [c.parallel + 5, focus(1.43, 748, 420)], [c.parallel + 53, focus(2.1, 527, 526)],
  [c.worktree + 35, focus(3.45, 467, 563)], [c.separate + 30, focus(3.66, 463, 568)],
  [c.changes - 8, wide], [c.changes + 4, wide],
  [c.changes + 45, focus(1.85, 1128, 228)], [c.changes + 64, focus(1.85, 1128, 228)],
  [c.diff + 5, focus(2.12, 1168, 218)], [c.peach - 16, focus(2.12, 1168, 218)],
  [c.peach + 24, focus(3.35, 1074, 230)], [c.terminal - 40, focus(3.41, 1072, 229)],
  [c.terminal - 6, wide], [c.terminal + 16, wide],
  [c.terminal + 52, focus(2.69, 420, 701)], [c.run, focus(3.1, 414, 686)],
  [c.result + 36, focus(3.38, 413, 699)], [c.close - 15, focus(3.38, 413, 699)],
  [c.close + 24, wide]
], { ease: easeInOutCubic });

function recording(take: DesktopSource) {
  let timeline: number[];
  const at = (i: number) => (timeline ??= edit(take))[Math.min(i, frames - 1)];
  const view = group({
    size: [stage.w, stage.h], duration,
    layers: [layer(windowChrome(take, { title: 'T3 Code', cropTop: 52, theme: 'dark', background: '#1b1b24' }), {
      duration, timeRemap: time => {
        const f = Math.round(time * fps);
        // Show the saved thread in the sidebar while the voice explains returning to it.
        return f >= c.context - 11 && f < c.prompt - 17 ? take.markers!.wide : at(f) / fps;
      },
      scale: (t, info) => camera(t * fps, info)[0],
      position: (t, info) => {
        const [, x, y] = camera(t * fps, info);
        return [x, y];
      }
    })]
  });
  // Find the first frame showing each event after retiming, excluding the opening preview.
  const sounds = cues(() => {
    timeline = edit(take);
    return take.moments.filter(m => m.time >= take.markers!.project).map(({ time, type }, i) => {
      const frame = timeline.findIndex((f, j) => j >= c.project - 18 && f >= Math.round(time * fps));
      return { at: frame / fps, sound: type === 'click' ? sfx.click() : sfx.key({ pitch: i % 5 - 2 }),
        volume: type === 'click' ? 0.24 : 0.115 };
    });
  });
  return [layer(view, { anchor: [0, 0], position: [stage.x, stage.y], mask: clipRect({ radius: 18 }) }), sounds];
}

const chapters = [
  [c.providers, 'Choose', 'an agent', 'Connect a tool you already use,', 'like Claude Code or Codex.'],
  [c.project - 18, 'Open', 'a project', 'Aurora is a small program', 'that prints a color palette.'],
  [c.thread, 'One task,', 'one thread', 'Keep the conversation with', 'the work it belongs to.'],
  [c.access, 'Set the', 'permissions', 'Choose when the agent', 'needs your approval.'],
  [c.parallel, 'Try ideas', 'in parallel', 'Git worktrees give each task', 'its own working folder.'],
  [c.changes, 'Review', 'the diff', 'See the exact lines that', 'changed in each file.'],
  [c.terminal, 'Run it', 'locally', 'Try the code in the terminal', 'right inside the project.']
] as const;

function rect(ctx: Context2D, x: number, y: number, w: number, h: number, radius: number, color: string) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function palette(ctx: Context2D, x: number, y: number, w: number, h: number, f: number, start: number) {
  colors.forEach((color, i) => {
    const p = progress(f, start + i * 2, 14);
    if (p > 0) rect(ctx, x + i * w, y + (1 - p) * h, w * 0.81, h * p, w * 0.1, color);
  });
}

const backdrop = () => paint((ctx, { frame: f }) => {
  const g = ctx.createLinearGradient(20, 20, 1890, 1060);
  g.addColorStop(0, '#0c0f1f');
  g.addColorStop(0.35, '#10112a');
  g.addColorStop(0.76, '#2c2067');
  g.addColorStop(1, '#793675');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1920, 1080);
  const light = ctx.createRadialGradient(1190, 40, 50, 1190, 40, 950);
  light.addColorStop(0, '#355cb5aa');
  light.addColorStop(1, '#355cb500');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 1920, 1080);
  const drift = 42 * Math.sin(f / 147);
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 56; i++) {
    ctx.beginPath();
    ctx.moveTo(-5, 840 + i * 8 + drift);
    ctx.bezierCurveTo(650, 1150 - i * 6, 1660, 1120 + i * 4 + drift, 1930, 216 + i * 13);
    ctx.strokeStyle = colors[Math.floor(i / 10)] + '2e';
    ctx.stroke();
  }
});

// A fan of the six colors in the sample project opens behind the title.
function cover(ctx: Context2D, f: number) {
  const enter = progress(f, -7, 25);
  const exit = progress(f, c.agent - 24, 24, easeInOutCubic);
  ctx.save();
  ctx.globalAlpha *= 1 - exit;
  ctx.translate(121 - exit * 80, 25 * (1 - enter));
  print(ctx, 'T3 Code', -9, 505, { font, weight: 800, size: 166, spacing: -8, alpha: enter });
  print(ctx, 'An open-source workspace', 1, 600, { font, weight: 500, size: 47, color: '#d2d9ff', alpha: progress(f, 10, 18) });
  print(ctx, 'for AI coding agents', 1, 661, { font, weight: 500, size: 47, color: '#d2d9ff', alpha: progress(f, 14, 18) });
  palette(ctx, 3, 306, 42, 25, f, 0);
  ctx.restore();
  for (let i = 0; i < 6; i++) {
    const open = progress(f, 5 + i * 2, 39);
    ctx.save();
    ctx.globalAlpha *= open * (1 - exit);
    ctx.translate(1280 + 250 * exit, 804 + 115 * (1 - open));
    ctx.rotate((-0.74 + i * 0.327) * open + 0.0005 * f);
    ctx.shadowColor = '#08091e55';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 13;
    rect(ctx, -96, -574, 192, 660, 30, colors[i]);
    ctx.shadowColor = 'transparent';
    rect(ctx, -72, -545, 144, 96, 14, '#ffffff40');
    print(ctx, ['Glacier', 'Sky', 'Iris', 'Orchid', 'Coral', 'Peach'][i], 0, -483,
      { font, size: 32, color: '#14132e', weight: 700, align: 'center' });
    if (i === 5) {
      print(ctx, '#FDBA74', 0, -400, { size: 24, font: 'monospace', weight: 600, color: '#602e21', align: 'center' });
      rect(ctx, -22, -22, 44, 44, 22, '#191734');
      rect(ctx, -10, -10, 20, 20, 10, '#fab49c');
    }
    ctx.restore();
  }
}

function heading(ctx: Context2D, f: number) {
  const index = chapters.findLastIndex(row => f >= row[0]);
  const last = f >= c.close;
  const [start, line1, line2, note1, note2] = last
    ? [c.close, 'One', 'workspace', 'Request, change, and result.', 't3.codes'] as const
    : chapters[index] ?? [c.agent, 'What can', 'an agent do?', '', ''] as const;
  const color = last ? colors[0] : colors[(index + 6) % 6];
  const reveal = progress(f, start, 16);
  ctx.save();
  palette(ctx, 98, 92, 16, 30, f, c.agent - 7);
  print(ctx, 'T3 Code', 213, 122, { font, size: 42, weight: 700, spacing: -1.5 });
  if (index >= 0) {
    chapters.forEach(([at], i) => {
      const x = 1228 + i * 87;
      const p = progress(f, at, (chapters[i + 1]?.[0] ?? c.close) - at, t => t);
      rect(ctx, x, 107, 78, 6, 3, '#ffffff32');
      if (p > 0) rect(ctx, x, 107, 78 * p, 6, 3, colors[i % colors.length]);
    });
  }
  ctx.translate(100, 18 * (1 - reveal));
  ctx.globalAlpha *= reveal;
  const label = last ? 'T3 CODE' : index < 0 ? 'THE BASICS' : '0' + (index + 1) + '  /  07';
  print(ctx, label, 1, 336, { size: 25, font: 'monospace', weight: 600, color, spacing: 2 });
  const headline = Math.min(87, Math.round(940 / Math.max(line1.length, line2.length)));
  print(ctx, line1, -4, 451, { font, size: headline, weight: 700, spacing: -3 });
  print(ctx, line2, -4, 546, { font, size: headline, weight: 700, spacing: -3, color });
  if (index < 0) {
    ['Read the project', 'Edit files', 'Run commands'].forEach((title, i) => {
      const a = progress(f, c.actions + [8, 50, 81][i], 13);
      if (!a) return;
      ctx.save();
      ctx.globalAlpha *= a;
      rect(ctx, 1, 614 + i * 57, 16, 16, 4, colors[i]);
      print(ctx, title, 37 + (1 - a) * 22, 633 + i * 57, { font, size: 34, weight: 500 });
      ctx.restore();
    });
  } else {
    for (const [i, title] of [note1, note2].entries()) {
      print(ctx, title, 0, 636 + i * 47, { font, size: 31, color: last && i ? color : '#d2d6ee',
        weight: last && i ? 700 : 400, alpha: progress(f, start + 6 + i * 2, 17) });
    }
    if (index === 1) palette(ctx, 1, 746, 53, 47, f, c.colors + 7);
    if (index === 6 && !last) {
      ctx.globalAlpha *= progress(f, c.terminal + 4, 14);
      rect(ctx, 0, 738, 114, 62, 13, '#f5f7ff23');
      rect(ctx, 157, 738, 64, 62, 13, '#f5f7ff23');
      for (const [key, x] of [['Ctrl', 57], ['+', 135], ['J', 189]] as const) {
        print(ctx, key, x, 780, { font, size: 30, weight: 600, align: 'center' });
      }
    }
    if (index === 5 && f >= c.peach) {
      const a = progress(f, c.peach, 16);
      ctx.globalAlpha *= a;
      rect(ctx, 1, 747, 43, 43, 10, colors[5]);
      print(ctx, 'Peach   #FDBA74', 65, 779, { font: 'monospace', size: 28, weight: 500, color: '#ffd3ac' });
    }
  }
  ctx.restore();
}

const visible = (f: number) => progress(f, c.agent - 15, 16, easeInOutCubic);
const titles = () => paint((ctx, { frame: f }) => {
  if (f < c.agent) cover(ctx, f);
  if (f < c.agent - 15) return;
  ctx.globalAlpha *= visible(f);
  heading(ctx, f);
  ctx.shadowColor = '#02011599';
  ctx.shadowBlur = 55;
  ctx.shadowOffsetY = 18;
  rect(ctx, stage.x, stage.y, stage.w, stage.h, 18, '#060712');
});

// Point out the corresponding area of the actual app as the narrator names it.
function highlights() {
  return paint((ctx, { frame: f }) => {
    const [k, x, y] = camera(f, { fps, duration });
    const show = (from: number, to: number, left: number, top: number, w: number, h: number, color: string) => {
      if (f < from || f >= to) return;
      const amount = progress(f, from, 10) * progress(to - f, 0, 10);
      ctx.save();
      ctx.globalAlpha *= amount;
      rect(ctx, stage.x + x + k * (left - 720), stage.y + y + k * (top - 460), k * w, k * h, 10, color + '13');
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    };
    show(c.providers + 50, c.account + 15, 479, 211, 613, 105, colors[0]);
    show(c.account + 10, c.project - 19, 1011, 215, 82, 99, colors[0]);
    show(c.context + 5, c.prompt - 18, 6, 100, 244, 82, colors[2]);
    show(c.separate - 27, c.changes - 45, 392, 606, 144, 28, colors[4]);
    show(c.result + 20, c.close - 13, 257, 731, 249, 20, colors[5]);
    show(c.close + 31, frames - 14, 299, 251, 558, 123, colors[2]);
    show(c.close + 79, frames - 14, 908, 199, 388, 37, colors[5]);
    show(c.close + 119, frames - 14, 258, 622, 287, 148, colors[0]);
  });
}

export default function tour() {
  const take = tourRecording();
  const [view, sounds] = recording(take);
  return composition({
    size: [1920, 1080], fps, duration,
    layers: [
      backdrop(), titles(), layer(view, { opacity: t => visible(t * fps) }), highlights(), sounds,
      audio(narration)
    ]
  });
}
