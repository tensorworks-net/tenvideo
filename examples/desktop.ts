// T3 Code's Linux desktop app, recorded in a fresh home. Tested with v0.1.16, in English.
// T3_CODE_BIN=/path/to/t3code npm run tenvideo -- render examples/desktop.ts
// npm run tenvideo -- render examples/desktop.ts --reuse --set chrome=windows
import { composition, group, keyframes, layer, linearGradient, paint, text } from '@tensorworks-net/tenvideo';
import { windowChrome, type ChromeStyle, type DesktopSource } from '@tensorworks-net/tenvideo-desktop';
import { cues, sfx } from '@tensorworks-net/tenvideo-synth';
import { t3Recording } from './lib/t3.ts';

export { t3Recording };

// Frame the take first. The camera moves the shadow, chrome, pointer and app together.
function closeUps(take: DesktopSource, style: ChromeStyle) {
  const window = windowChrome(take, { style, cropTop: 52, theme: 'dark', background: '#1b1b24' });
  const { width, height } = window.size!;
  const shadow = paint((ctx, { density }) => {
    ctx.shadowColor = '#07031fa0';
    ctx.shadowBlur = 60 * density;
    ctx.shadowOffsetY = 19 * density;
    ctx.fillStyle = '#07031f';
    ctx.beginPath();
    ctx.roundRect(1, 1, width - 2, height - 2, 10);
    ctx.fill();
  });
  const subject = group({ size: [width, height], layers: [shadow, window] });

  // Focus points use the same desktop coordinates as the input script. Interpolate
  // the window's screen position so each move follows a straight line.
  const offset = height - take.size.height;
  const focus = (zoom: number, x: number, y: number) =>
    [zoom, 960 + (width / 2 - x) * zoom, 462 + (height / 2 - y - offset) * zoom] as const;
  const wide = [1, 960, 462] as const;
  // Keep the controls in shot as the camera approaches the Add project button.
  const approach = [1.25, 960, 14 + height * 1.25 / 2] as const;
  const picker = focus(2.1, 720, 361);
  const terminal = focus(3.6, 428, 696);
  const review = focus(2.8, 1204, 261);
  const shot = (time: number) => {
    const { open, terminal: start, changes, code, wide: end } = take.markers!;
    return keyframes([
      [0.3, wide], [1.4, approach], [2.6, picker], [open, picker], [open + 0.85, wide],
      [start + 0.1, wide], [start + 1.12, terminal], [changes, terminal], [changes + 0.95, wide],
      [code - 0.3, wide], [code + 0.8, review], [end, review], [end + 1, wide]
    ], { ease: 'easeInOutCubic' })(time, { fps: 30, duration: take.duration! });
  };
  // Leave the chapter heading above the camera's viewport.
  return group({
    size: [1920, 968], clip: true,
    layers: [layer(subject, {
      scale: time => shot(time)[0],
      position: time => {
        const [, x, y] = shot(time);
        return [x, y];
      }
    })]
  });
}

const colors = ['#5eead4', '#60a5fa', '#a78bfa', '#e879f9', '#fb7185', '#fdba74'];
const custom: ChromeStyle = (ctx, { width, height, title }) => {
  colors.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(18 + 14 * i, height / 2 - 6, 12, 12);
  });
  ctx.font = 'bold 15px monospace';
  ctx.fillStyle = '#eeeeff';
  ctx.fillText(title, 122, height / 2 + 5);
  ctx.fillStyle = '#aaaac8';
  ctx.textAlign = 'right';
  ctx.fillText('LINUX', width - 20, height / 2 + 5);
};

function backdrop(take: DesktopSource) {
  return paint((ctx, { time }) => {
    ctx.fillStyle = '#101022';
    ctx.fillRect(0, 0, 1920, 1080);
    const glow = (x: number, y: number, radius: number, color: string) => {
      const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
      light.addColorStop(0, color);
      light.addColorStop(1, color + '00');
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, 1920, 1080);
    };
    glow(130, 920, 990, '#3366e5');
    glow(1780, 590, 880, '#a04edb');
    glow(1260, 1220, 960, '#fa7594');
    const drift = 48 * Math.sin(time / 4);
    ctx.strokeStyle = 'rgba(245,243,255,0.13)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 44; i++) {
      ctx.beginPath();
      ctx.moveTo(-10, 300 + i * 19 + drift);
      ctx.bezierCurveTo(610, 1110 - i * 4, 1400, 1190 + i * 12, 1940, 154 + i * 15 - drift);
      ctx.stroke();
    }
    const chapter = ['Open a local project', 'Run the palette script', 'Review the changes'];
    const starts = [0, take.markers!.terminal, take.markers!.changes, take.duration!];
    const index = Math.min(2, starts.findLastIndex(t => time >= t));
    const fraction = (time - starts[index]) / (starts[index + 1] - starts[index]);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText('T3 Code', 240, 64);
    ctx.fillStyle = '#8989ac';
    ctx.font = '34px sans-serif';
    ctx.fillText('/', 435, 64);
    ctx.fillStyle = '#f0efff';
    ctx.fillText(chapter[index], 479, 64);
    for (let i = 0; i < 3; i++) {
      const x = 1440 + i * 82;
      ctx.fillStyle = '#ffffff40';
      ctx.fillRect(x, 62, 74, 5);
      ctx.fillStyle = colors[2 * i];
      ctx.fillRect(x, 62, 74 * (i < index ? 1 : i === index ? fraction : 0), 5);
    }
  });
}

export default function t3Demo({ chrome = 'mac', take = t3Recording() }: {
  chrome?: 'mac' | 'windows' | 'gnome' | 'custom';
  take?: DesktopSource;
} = {}) {
  const camera = closeUps(take, chrome === 'custom' ? custom : chrome);
  return composition({
    size: [1920, 1080], fps: 30,
    layers: [
      backdrop(take), layer(camera, { position: [960, 596] }),
      cues(() => take.moments.map(({ time, type }, i) => ({
        at: time, sound: type === 'click' ? sfx.click() : sfx.key({ pitch: i % 5 - 2 }), volume: type === 'click' ? 0.65 : 0.36
      })))
    ]
  });
}

// Four windows, one take. Render with --comp chromePreview --reuse as a still.
export function chromePreview() {
  const take = t3Recording();
  const styles = ['mac', 'windows', 'gnome', custom] as const;
  return composition({
    size: [1800, 1200], fps: 30, duration: 1,
    background: linearGradient(['#141535', '#39296d', '#783d75'], { angle: 125 }),
    layers: styles.flatMap((style, i) => {
      const x = 464 + (i % 2) * 872, y = 343 + Math.floor(i / 2) * 576;
      const window = windowChrome(take, { style, cropTop: 52, theme: i === 1 || i === 2 ? 'light' : 'dark' });
      return [
        layer(text(['macOS', 'Windows', 'GNOME', 'Custom'][i], { size: 28, weight: 600 }), { position: [x - 412, y - 287], anchor: [0, 0.5] }),
        layer(window, { position: [x, y], scale: 824 / take.size.width, freeze: [1.34, 2.8, 10.9, 17.5][i] })
      ];
    })
  });
}
