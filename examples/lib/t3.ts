import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { desktop, type DesktopDemo, type DesktopOptions, type DesktopSource } from '@tensorworks-net/tenvideo-desktop';

const palette = String.raw`const aurora = {
  Glacier: '#5eead4',
  Sky:     '#60a5fa',
  Iris:    '#a78bfa',
  Orchid:  '#e879f9',
  Coral:   '#fb7185',
  Peach:   '#fdba74',
}

for (const [name, hex] of Object.entries(aurora)) {
  const rgb = hex.slice(1).match(/../g)
    .map(pair => parseInt(pair, 16)).join(';')
  const chip = '\x1b[48;2;' + rgb + 'm          \x1b[0m'
  console.log(chip, ' ', name.padEnd(10), hex)
}
`;

// Both films use the same isolated T3 Code instance setup and project.
function app(command: string, tour: boolean): Omit<DesktopOptions, 'play'> {
  return {
    name: tour ? 'T3 Code tour' : 'T3 Code', command, viewport: [1440, 900], pixelRatio: 2, windowTitle: 'T3 Code',
    args: ['--ozone-platform=x11', '--force-device-scale-factor=2', '--force-dark-mode', '--disable-gpu', '--disable-dev-shm-usage'],
    env: { SHELL: '/bin/bash', PATH: `${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`, DO_NOT_TRACK: '1' },
    pointer: [0.68, 0.7], cursor: { scale: 0.79, ring: { color: '#99dcff', size: 66 } },
    cache: true, version: [palette, start, project, terminal, review].join('\n'),
    setup(home) {
      const cwd = join(home, 'aurora');
      mkdirSync(cwd);
      execFileSync('git', ['init', '-q', '-b', 'main'], { cwd });
      if (tour) {
        // The tour reviews a prepared one-line change. No provider account or agent run is required.
        writeFileSync(join(cwd, 'palette.js'), palette.replace(/^  Peach:.*\n/m, ''));
        execFileSync('git', ['add', 'palette.js'], { cwd });
        execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.org', 'commit', '-qm', 'Initial palette'], { cwd });
      }
      writeFileSync(join(cwd, 'palette.js'), palette);
      writeFileSync(join(home, '.hushlogin'), '');
      writeFileSync(join(home, '.bashrc'), "export PS1='\\[\\e[96m\\]aurora \\[\\e[0m\\]$ '\n");
    },
    async prepare(stage) {
      // Wait for the sign-in panel, skip sign-in, then choose Start without an agent.
      await stage.until(() => stage.pixel([526, 440])[0] === 9 && stage.pixel([100, 440])[0] === 0, { timeout: 30, after: 0.4 });
      await stage.click([720, 572]);
      await stage.until(() => stage.pixel([1037, 245])[2] > 100);
      if (!tour) await start(stage);
    }
  };
}

async function start(demo: DesktopDemo) {
  await demo.click([936, 500], { ready: () => demo.pixel([697, 515])[2] > 150, after: 0.45 });
}

async function project(demo: DesktopDemo) {
  // Software compositing of the blurred picker can take longer than a
  // keystroke. Wait for the actual row or text before sampling that frame.
  await demo.click([754, 518], {
    duration: 0.65, arc: 32, after: 0.55, ready: () => demo.pixel([480, 250])[0] > 100
  });
  await demo.click([511, 359], {
    duration: 0.58, arc: -24,
    hover: ({ y }) => y >= 438 || demo.pixel([747, y])[0] >= 9,
    ready: () => demo.pixel([476, 250])[0] > 200 && demo.pixel([480, 250])[0] < 50
  });
  await demo.moveTo([664, 393], { duration: 0.36 });
  // Follow the right edge of the text beyond the initial ~/ and blinking caret.
  let edge = 489;
  await demo.type('aurora', {
    perChar: 0.115, after: 0.4,
    ready() {
      for (let x = edge + 12; x >= edge + 3; x--) {
        if (demo.pixel([x, 248])[0] > 75 || demo.pixel([x, 251])[0] > 75) { edge = x; return true; }
      }
      return false;
    }
  });
  demo.mark('open');
  await demo.press('Enter', { after: 1.65, ready: () => demo.pixel([476, 250])[0] < 100 });
}

async function terminal(demo: DesktopDemo) {
  demo.mark('terminal');
  demo.showPointer(false);
  await demo.press('Control+j', { after: 1.5, ready: () => demo.pixel([265, 632])[2] > 100 });
  await demo.type('node palette.js', {
    perChar: 0.105, after: 0.28,
    // The terminal's block caret advances one cell with each character.
    ready: (_, i) => demo.pixel([334 + (i + 1) * 7.8, 634])[0] > 100
  });
  demo.mark('run');
  await demo.press('Enter', { after: 2.35, ready: () => demo.pixel([270, 655])[1] > 200 });
}

async function review(demo: DesktopDemo) {
  demo.mark('changes');
  await demo.pause(0.65);
  demo.showPointer();
  await demo.click([1204, 267], {
    duration: 0.85, arc: -44, after: 0.7, ready: () => demo.pixel([895, 270])[0] < 5
  });
  await demo.click([916, 107], {
    duration: 0.58, after: 0.3, ready: () => [130, 152, 172, 192, 212, 232, 252].some(y => demo.pixel([902, y])[1] > 140)
  });
  demo.mark('code');
  await demo.moveTo([1390, 465], { duration: 0.74, arc: -44 });
  await demo.pause(2.15);
}

export function t3Recording({ command = process.env.T3_CODE_BIN ?? 't3code' } = {}): DesktopSource {
  return desktop({
    ...app(command, false),
    async play(demo) {
      await demo.pause(0.72);
      await project(demo);
      await terminal(demo);
      await review(demo);
      demo.mark('wide');
      await demo.pause(1.85);
    }
  });
}

export function tourRecording() {
  return desktop({
    ...app(process.env.T3_CODE_BIN ?? 't3code', true),
    settle: 0.09,
    async play(demo) {
      demo.showPointer(false);
      await demo.pause(0.4);
      demo.mark('start');
      await start(demo);
      demo.showPointer();
      demo.mark('project');
      await project(demo);
      demo.mark('thread');
      await demo.click([555, 421], { duration: 0.55 });
      demo.showPointer(false);
      demo.mark('prompt');
      await demo.type('Add Peach to our palette.', { perChar: 0.079, jitter: 0.23, after: 0.55 });

      demo.mark('access');
      demo.showPointer();
      await demo.click([1061, 529], { duration: 0.8, arc: 52, ready: () => demo.pixel([970, 417])[0] > 20 });
      demo.mark('permissions');
      await demo.moveTo([857, 427], { duration: 0.52, arc: 18 });
      demo.mark('supervised');
      await demo.pause(0.42);
      await demo.click([857, 427], { after: 0.56 });

      demo.mark('workspace');
      await demo.click([455, 528], { duration: 0.75, arc: 46, ready: () => demo.pixel([475, 563])[0] > 5 });
      await demo.moveTo([479, 620], { duration: 0.42 });
      demo.mark('worktree');
      await demo.pause(0.63);
      await demo.press('Escape', { after: 0.42 });
      await review(demo);
      await terminal(demo);
      demo.mark('wide');
      await demo.pause(1);
    }
  });
}
