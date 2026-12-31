// npm run tenvideo -- render examples/project.ts
// The JSON is the editable document. Only the host chooses the scripts and maps asset ids to files.
import { join } from 'node:path';
import { compileProject, defineSegment, parseProject, projectDefinitions } from '@tensorworks-net/tenvideo';
import { chords, song } from '@tensorworks-net/tenvideo-synth';
import { loadTrack, subjectScript, track } from '@tensorworks-net/tenvideo-track';
import document from './project.json' with { type: 'json' };

const music = defineSegment({
  id: 'chords', kind: 'layer', parameters: { bpm: { type: 'number', min: 40, max: 240, default: 120 } }
}, ({ bpm }) => ({
  layer: song({ bpm, bars: 4, tracks: [{ instrument: 'pad', play: chords('Cmaj7 Am7 Fmaj7 G7') }] }, { fadeOut: 1 })
}));

const asset = (name: string) => join(import.meta.dirname, 'assets', name);
const subject = subjectScript(async (file, request) => {
  // The sample ships with this selection already tracked. A new selection needs the model.
  if (request.box.join() === '467,123,617,490' && request.at === 0 && request.from === 0 && request.to <= 7.34)
    return loadTrack(asset('skater.track'));
  return track(file, request);
});

const scripts = [music, subject];
const project = parseProject(document, [...projectDefinitions, ...scripts.map(s => s.definition)]);
export default await compileProject(project, {
  scripts,
  resolveAsset({ id, kind }) {
    if (id === 'rink' && kind === 'video') return asset('skater.webm');
    throw new Error('Unknown asset ' + id);
  }
});
