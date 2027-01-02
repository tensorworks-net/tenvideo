// What a render draws from (decoders, photos) is let go of when it was not drawn for a while: see idle.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Idle } from '../src/idle.ts';

const kept = (options: ConstructorParameters<typeof Idle>[0]) => {
  const idle = new Idle(options), gone: string[] = [];
  const draw = (name: string, frame: number, bytes = 0, drawn: Promise<void> = Promise.resolve()) => idle.draw(name, frame, bytes, () => gone.push(name), () => drawn);
  return { idle, gone, draw };
};

test('what was not drawn for a while is let go of, however often a frame is drawn', async () => {
  const { gone, draw } = kept({ patience: 3 });
  await draw('a', 0);
  await draw('b', 0);
  for (let i = 0; i < 20; i++) await draw('b', 1);
  await draw('b', 2);
  await draw('b', 3);
  assert.deepEqual(gone, []);
  await draw('b', 4);
  assert.deepEqual(gone, ['a']);
  // (frames come in any order, and what is had again counts anew)
  await draw('a', 1);
  for (const frame of [9, 2, 7]) await draw('b', frame);
  assert.deepEqual(gone, ['a']);
  await draw('b', 1);
  assert.deepEqual(gone, ['a', 'a']);
});

test('while there is room more is kept, and the one drawn longest ago goes first', async () => {
  const { idle, gone, draw } = kept({ patience: 1, room: 11 });
  for (const [frame, name] of ['a', 'b', 'c'].entries()) await draw(name, frame, 3);
  await draw('a', 3, 3);
  for (let frame = 4; frame < 10; frame++) await draw('d', frame, 1);
  assert.deepEqual(gone, [], 'all four are ten');
  await draw('e', 10, 4);
  assert.deepEqual(gone, ['b', 'c']);
  idle.forget('a');
  await draw('f', 20, 9);
  await draw('f', 21, 9);
  assert.deepEqual(gone, ['b', 'c', 'd', 'e'], 'what was forgotten is its owner\'s to let go of');
});

test('what is being drawn from stays, whoever else draws meanwhile', async () => {
  const { gone, draw } = kept({ patience: 1 });
  let done = () => {};
  const slow = draw('a', 0, 0, new Promise(resolve => { done = resolve; }));
  for (let frame = 1; frame < 9; frame++) await draw('b', frame);
  assert.deepEqual(gone, []);
  done();
  await slow;
  await draw('b', 9);
  assert.deepEqual(gone, []);
  await draw('b', 10);
  assert.deepEqual(gone, ['a']);
});
