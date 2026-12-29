import { test, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

const realFetch = globalThis.fetch;
let artFolder;
let download;
let warnings;

const plain = (width, height, fileType) =>
  sharp({ create: { width, height, channels: 3, background: '#234' } })
    .toFormat(fileType)
    .toBuffer();
// noise can't be compressed: about 3 bytes a pixel as PNG
const noise = (size, channels = 3) =>
  sharp(randomBytes(size * size * channels), {
    raw: { width: size, height: size, channels },
  })
    .png()
    .toBuffer();
const sizeOf = async file => {
  const { width, height, format } = await sharp(
    await readFile(join(artFolder, file)),
  ).metadata();
  return [width, height, format];
};
const save = (id, bytes, fileType) => {
  globalThis.fetch = async () => new Response(bytes);
  return download(
    new Map([[id, `https://cdn.example.test/x.${fileType}`]]),
    true,
  );
};

before(async () => {
  artFolder = await mkdtemp(join(tmpdir(), 'art-downloader-test-'));
  process.env.ART_FOLDER = artFolder;
  ({ downloadImageForMBIDs: download } = await import('../modules/fetch.js'));
  warnings = mock.method(console, 'warn', () => {});
});
afterEach(() => warnings.mock.resetCalls());
after(async () => {
  mock.restoreAll();
  globalThis.fetch = realFetch;
  await rm(artFolder, { recursive: true, force: true });
});

test('large art is made to fit in 1200 by 1200, as the same file type', async () => {
  await save('wide', await plain(3326, 3035, 'jpeg'), 'jpg');
  assert.deepEqual(await sizeOf('wide.jpg'), [1200, 1095, 'jpeg']);
  await save('square', await plain(4000, 4000, 'png'), 'png');
  assert.deepEqual(await sizeOf('square.png'), [1200, 1200, 'png']);
  assert.equal(warnings.mock.callCount(), 0);
});

test('art of 1200 pixels or less is saved as it is', async () => {
  const bytes = await plain(1200, 1200, 'jpeg');
  await save('fits', bytes, 'jpg');
  assert.deepEqual(await readFile(join(artFolder, 'fits.jpg')), bytes);
});

test('art over 1 MB is saved with a message', async () => {
  await save('heavy', await noise(800), 'png');
  assert.deepEqual(await sizeOf('heavy.png'), [800, 800, 'png']);
  assert.equal(warnings.mock.callCount(), 1);
  assert.match(warnings.mock.calls[0].arguments[0], /Large artwork.*heavy/);
});

test('art over 5 MB is not saved, and fails', async () => {
  // four channels: 1200 by 1200 is over 5 MB
  await save('huge', await noise(1200, 4), 'png');
  assert.ok(!(await readdir(artFolder)).some(file => /^huge/.test(file)));
  assert.equal(warnings.mock.callCount(), 1);
  assert.match(warnings.mock.calls[0].arguments[0], /Failed.*huge.*5 MB/);
});
