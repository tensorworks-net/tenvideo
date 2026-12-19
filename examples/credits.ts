// End credits, as a feature film runs them: the principal credits as cards over a moving backdrop, the title, then
// the crawl on black (cast, departments, songs, logos, the small print) that stops on the studio's mark. The film
// and everyone in it are made up.
//
// The other exports show the same module in other styles: `classic` (pages, a serif with dotted leaders), `modern`
// (a crawl beside a picture), `typed` (a typewritten crawl), `poster` (a billing block) and `tv` (a ticker). A
// children's programme's credits are in kids-credits.ts.
//
//   tenvideo render examples/credits.ts --profile production -o credits.mp4
//   tenvideo render examples/credits.ts --comp classic -o classic.mp4
//
// The fonts come from Google Fonts the first time (and from the cache after); offline, the system's are used.
import { composition, fade, googleFont, grain, group, layer, paint, sequence, solid, text, vignette, type Source } from '@tensorworks-net/tenvideo';
import { billing, cards, crawl, credit, heading, legal, logos, names, note, pageBreak, parseCredits, roles, song, space, ticker, title, type Block } from '@tensorworks-net/tenvideo-credits';
import { chords, melody, song as score } from '@tensorworks-net/tenvideo-synth';

import { labsLogo } from './lib/labs.ts';

const SIZE: [number, number] = [1920, 1080], FPS = 24;
const sans = await googleFont('Jost', { weights: [300, 400, 500] }).catch(() => 'sans-serif');
const serif = await googleFont('Cormorant Garamond', { weights: [400, 500], italic: true }).catch(() => 'serif');
const narrow = await googleFont('Antonio', { weights: [300, 400] }).catch(() => 'sans-serif');
const mono = await googleFont('Courier Prime', { weights: [400] }).catch(() => 'monospace');

// ---- who made it ----

const principals: Block[] = [
  credit('Directed by', 'Mara Ellison'),
  credit('Written by', 'Tomas Okafor', 'Lena Brandt'),
  credit('Produced by', 'Idris Calloway', 'Sunniva Holt'),
  credit('Executive Producers', 'Rafael Quintero', 'Mei-Lin Zhao', 'Dorothea Pryce'),
  credit('Director of Photography', 'Ansel Varga'),
  credit('Production Designer', 'Beatrix Lowell'),
  credit('Edited by', 'Oskar Nilsen'),
  credit('Music by', 'Elias Thorne'),
  title('The Quiet Meridian')
];

// (a long list wants plain text: parseCredits() reads it)
const crew = parseCredits(`
  # Cast
  Ines Calder :: Odile Marchetti
  Captain Jonah Roe :: Tobias Arkwright
  Wren Calder :: Saoirse Whitlock
  The Lightkeeper :: Emeka Adeyemi
  Dr. Halvard Lund :: Mikkel Aasen
  Petra Voss :: Yelena Sokolova
  Harbormaster Quill :: Desmond Achterberg
  Young Ines :: Clementine Faure
  Radio Operator :: Hiroshi Tanabe
  Ferryman :: Lorcan Byrne
  Customs Officer :: Nadia El-Amin
  Stunt Coordinator :: Gideon Okonkwo

  Unit Production Manager :: Florence Abernathy
  First Assistant Director :: Kwame Mensah
  Second Assistant Director :: Ingrid Solheim

  # Camera
  Camera Operator :: Luca Benedetti
  First Assistant Camera :: Thandiwe Nkosi
  Second Assistant Camera :: Calla Whitfield
  Steadicam Operator :: Matteo Ricci
  Digital Imaging Technician :: Soren Kjeldsen
  Underwater Camera :: Marisol Etxeberria
  Still Photographer :: Anouk Vermeulen

  # Art Department
  Supervising Art Director :: Cornelius Vane
  Set Decorator :: Philippa Greaves
  Property Master :: Hamish Drummond
  Scenic Artists :: Rosalind Ashby :: Teodor Mikkelsen :: Wanjiru Kamau

  # Costume, Hair and Makeup
  Costume Designer :: Amara Diallo
  Key Makeup Artist :: Elodie Charpentier
  Key Hair Stylist :: Benedikt Reinholt

  # Sound
  Production Sound Mixer :: Aurelio Santangelo
  Supervising Sound Editor :: Greta Lindqvist
  Re-recording Mixers :: Jasper Holloway :: Noor Haddad
  Foley Artist :: Imogen Tate

  # Lighting and Grip
  Gaffer :: Ayo Brandt
  Best Boy Electric :: Casimir Nowak
  Key Grip :: Dashiell Moreno
  Dolly Grip :: Ottoline Reyes

  # Marine Unit
  Marine Coordinator :: Bjorn Halvorsen
  Boat Captains :: Siobhan Kearney :: Tavita Leota
`);

// (and a list that is only names can be made in code: these are put together from two short lists)
const FIRST = ['Adaeze', 'Bram', 'Carys', 'Dmitri', 'Esme', 'Farid', 'Giulia', 'Henrik', 'Ilse', 'Jun', 'Kalinda', 'Leander', 'Mirela', 'Nikolai', 'Oona', 'Pavel', 'Quentin', 'Rhea', 'Stellan', 'Tamsin', 'Ulla', 'Viggo', 'Winona', 'Xavi', 'Yusuf', 'Zora'];
const LAST = ['Albrecht', 'Bellweather', 'Castellan', 'Dunmore', 'Eriksen', 'Fontaine', 'Galloway', 'Hawthorne', 'Ibarra', 'Jovanovic', 'Kowalczyk', 'Lindgren', 'Montague', 'Nakamura', 'Oyelaran', 'Petrakis', 'Quimby', 'Rasmussen', 'Sandoval', 'Thackeray', 'Underhill', 'Valdivia', 'Westergaard', 'Yamada', 'Zielinski'];
const people = (count: number, from = 0) => Array.from({ length: count }, (_, i) => `${FIRST[(from + i * 7) % FIRST.length]} ${LAST[(from * 3 + i * 11) % LAST.length]}`);

const plate = (over: string, word: string, wide = 330): Source => paint(ctx => {
  ctx.strokeStyle = ctx.fillStyle = '#e4e4e0';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(3, 3, wide - 6, 134, 14); ctx.stroke();
  ctx.textAlign = 'center';
  ctx.font = `300 19px ${sans}`; ctx.letterSpacing = '6px'; ctx.fillText(over, wide / 2 + 3, 46);
  ctx.font = `500 44px ${sans}`; ctx.letterSpacing = '8px'; ctx.fillText(word, wide / 2 + 4, 106);
}, { size: [wide, 140] });

const roll: Block[] = [
  ...crew,
  heading('Visual Effects by Halcyon Works'),
  roles({ 'Visual Effects Supervisor': 'Evander Roslin', 'Visual Effects Producer': 'Liesel Okafor', 'Compositing Supervisor': 'Rahim Farouk' }),
  names(people(24), { columns: 3 }),
  heading('Music'),
  roles({ 'Score Performed by': 'The Northlight Sinfonia', 'Conducted by': 'Elias Thorne', 'Orchestrations': 'Vesna Dragomir', 'Scoring Mixer': 'Callum Reyes-Whitby', 'Music Editor': 'Annika Solberg' }),
  song('Low Tide', 'Written by Hollis Vane and Mara Ellison', 'Performed by The Lanterns', 'Courtesy of Saltmarsh Recordings'),
  song('The Keeper’s Waltz', 'Written and performed by Elias Thorne'),
  heading('Special Thanks'),
  names(people(12, 9), { columns: 3 }),
  note('Filmed on location on the Faraday Coast and at Northlight Stages. The producers wish to thank the harbor crews, the keepers of Skerry Point and everyone who lent a boat.'),
  space(2),
  logos([plate('SOUND MIX BY', 'LUMEN', 300), plate('COLOR BY', 'KESTREL', 330), plate('CAMERAS BY', 'TIDEWATER', 400)], { height: 3.2, gap: 2.4 }),
  space(1.5),
  legal('The persons and events in this motion picture are fictitious. Any similarity to actual persons, living or dead, or to actual events is unintentional. This motion picture is protected under the laws of the countries in which it is shown; unauthorized duplication, distribution or exhibition may result in civil liability and criminal prosecution.', { width: 0.66 }),
  pageBreak(),                                   // (with end: 'hold', what comes after this is what stops mid-frame, by itself)
  logos(labsLogo(sans, () => music.atBar(21) - opening.duration!), { height: 14 })
];

// ---- the film ----

const cinema = { preset: 'cinema' as const, font: sans };

// Behind the cards: soft lights adrift in the dark, slowly, with grain over them
const lights = paint((ctx, frame) => {
  const [width, height] = SIZE, sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#02060c'); sky.addColorStop(0.62, '#06131d'); sky.addColorStop(1, '#010305');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 26; i++) {
    const dx = Math.sin(frame.time * 0.11 + i * 1.7) * 140, dy = Math.cos(frame.time * 0.09 + i * 2.3) * 70;
    const x = ((i * 0.381966) % 1) * width + dx + frame.time * (6 + (i % 5) * 3), y = height * (0.3 + ((i * 0.618034) % 1) * 0.62) + dy, radius = 50 + ((i * 37) % 170);
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius), warm = i % 3 === 0;
    glow.addColorStop(0, warm ? 'rgba(255, 176, 96, 0.16)' : 'rgba(86, 168, 196, 0.13)');
    glow.addColorStop(0.55, warm ? 'rgba(255, 150, 70, 0.07)' : 'rgba(60, 130, 170, 0.06)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
  }
}, { size: SIZE });

const opening = cards(principals, { size: SIZE, style: cinema, hold: page => (page.blocks[0].type === 'title' ? 3.4 : 1.7), in: 0.9, out: 0.7, gap: 0.25, drift: 0.035, spread: 0.05 });
const closing = crawl(roll, { size: SIZE, style: cinema, speed: 120, end: 'hold', hold: 5 });

const music = score({
  bpm: 56,
  tracks: [
    { instrument: 'pad', play: chords('Dm9 Bbmaj7 Fmaj7 Am7 Dm9 Gm7 Bbmaj7 A7sus4'), volume: 0.8 },
    { instrument: 'strings', play: melody('~:4 A4:4 ~:2 F4:2 E4:4 ~:4 D5:4 ~:2 C5:2 A4:4 ~:4', { step: 1 }), volume: 0.35 },
    { instrument: 'bass', play: 'D2:4 Bb1:4 F1:4 A1:4 D2:4 G1:4 Bb1:4 A1:4', volume: 0.5 }
  ]
}, { loop: true, fadeIn: 2.5, fadeOut: 6 });

export default composition({
  size: SIZE, fps: 60, background: '#000',
  layers: [
    sequence([
      group({ layers: [layer(lights, { enter: fade({ duration: 2 }), exit: fade({ duration: 2.2 }), effects: [vignette({ amount: 0.7 }), grain({ amount: 0.05 })] }), opening] }),
      closing,
      layer(solid('#000'), { duration: 1 })
    ]),
    layer(music, { volume: 0.55 })
  ]
});

// ---- the same module, other ways ----

const short: Block[] = [title('The Quiet Meridian', 'A Northlight Picture'), ...principals.slice(0, 3), heading('Cast'), crew[1], heading('Camera'), crew[4], song('Low Tide', 'Written by Hollis Vane', 'Performed by The Lanterns'), legal('© MMXXVI Northlight Pictures. All rights reserved.')];

// An older picture's: pages in a serif, roles in italics, dots leading to the names
export const classic = composition({
  size: SIZE, fps: FPS, background: '#0d0a07',
  layers: [layer(cards(short, { size: SIZE, style: { preset: 'classic', font: serif, size: 38 }, transition: 'fade', hold: 2.4 }), { effects: [vignette({ amount: 0.5 }), grain({ amount: 0.06 })] })]
});

// Large names from the left, crawling beside a picture (here, the lights)
export const modern = composition({
  size: SIZE, fps: FPS, background: '#0b0b0c',
  layers: [
    layer(lights, { position: [1340, 540], scale: 0.5 }),
    layer(crawl(short, { size: [960, 1080], style: { preset: 'modern', font: sans, width: 0.76 }, fade: 120, speed: 150 }), { position: [0, 0], anchor: [0, 0] })
  ]
});

// Typewritten
export const typed = composition({ size: SIZE, fps: FPS, background: '#14120e', layers: [crawl(short, { size: SIZE, style: { preset: 'typewriter', font: mono }, speed: 140 })] });

// A poster's billing block, under the title
export const poster = composition({
  size: SIZE, fps: FPS, duration: 6, background: '#000',
  layers: [
    layer(lights, { opacity: 0.8, effects: [vignette({ amount: 0.8 })] }),
    cards([title('The Quiet Meridian'), space(1.5), billing([
      'Northlight Pictures presents', ['a film by', 'Mara Ellison'], 'Odile Marchetti', 'Tobias Arkwright', '“The Quiet Meridian”', 'Saoirse Whitlock', 'Emeka Adeyemi',
      ['casting by', 'Priya Ramaswamy'], ['music by', 'Elias Thorne'], ['costume designer', 'Amara Diallo'], ['edited by', 'Oskar Nilsen'], ['production designer', 'Beatrix Lowell'],
      ['director of photography', 'Ansel Varga'], ['executive producers', 'Rafael Quintero'], 'Mei-Lin Zhao', 'Dorothea Pryce', ['produced by', 'Idris Calloway'], 'Sunniva Holt',
      ['written by', 'Tomas Okafor & Lena Brandt'], ['directed by', 'Mara Ellison']
    ], { font: narrow, weight: 300, width: 0.8, condense: 0.8 })], { size: SIZE, style: cinema, hold: 5, in: 0.6, out: 0.4, fill: 0.9, apart: false })
  ]
});

// A ticker under the picture, as television runs credits
export const tv = composition({
  size: SIZE, fps: 30, background: '#000',
  layers: [
    layer(lights, { position: [960, 500], scale: 0.86 }),
    layer(text('Next: the late news', { font: sans, size: 44, weight: 500, fill: '#fff' }), { position: [140, 120], anchor: [0, 0.5] }),
    layer(ticker(short, { size: [1920, 72], style: { preset: 'cinema', font: sans, size: 28 }, background: '#101820' }), { position: [0, 1008], anchor: [0, 0] })
  ]
});
