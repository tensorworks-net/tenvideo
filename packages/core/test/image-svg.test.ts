// An image given as SVG text, as the image() and loadImage() comments promise.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composition, image, loadImage } from '../src/index.ts';
import { near, pixels } from './helpers.ts';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="20" height="20" fill="#f00"/></svg>';

test('SVG text loads as an image', async () => {
  const picture = await loadImage(`  ${svg}`);
  assert.equal(picture.width, 40);
  assert.equal(picture.height, 20);
  const [left, right] = await pixels(composition({ size: [40, 20], duration: 1, layers: [image(svg)] }), 0, [[5, 10], [35, 10]]);
  near(left, [255, 0, 0, 255]);
  near(right, [0, 0, 0, 0]);
});
