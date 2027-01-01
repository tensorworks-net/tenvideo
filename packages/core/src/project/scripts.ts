import type { SegmentScript } from './segment.ts';
import adjustment from './starters/adjustment.ts';
import audio from './starters/audio.ts';
import control from './starters/control.ts';
import film from './starters/film.ts';
import grain from './starters/grain.ts';
import group from './starters/group.ts';
import image from './starters/image.ts';
import mask from './starters/mask.ts';
import mix from './starters/mix.ts';
import solid from './starters/solid.ts';
import text from './starters/text.ts';
import transition from './starters/transition.ts';
import video from './starters/video.ts';

// The scripts every host has. Each is a file as an editor can put one in a project, to be changed there. Their definitions
// are in catalog.ts too, for a browser that has no renderer (project.test.ts compares them).
export const projectScripts: readonly SegmentScript[] = Object.entries({ solid, text, video, image, audio, film, group, mix, grain, mask, adjustment, transition, control })
  .map(([id, script]) => ({ ...script, definition: { ...script.definition, id } }));
