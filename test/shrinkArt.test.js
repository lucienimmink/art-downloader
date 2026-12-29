import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

let root;
let art;
let replaced;
let shrinkAllArt;
let updateWriteSource;
let originals;

const plain = (width, height, fileType, background = '#234') =>
  sharp({ create: { width, height, channels: 3, background } })
    .toFormat(fileType)
    .toBuffer();
const animation = async () =>
  sharp(
    [await plain(40, 40, 'png', '#f00'), await plain(40, 40, 'png', '#00f')],
    { join: { animated: true } },
  )
    .gif()
    .toBuffer();
const read = (folder, file) => readFile(join(folder, file));

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'art-downloader-test-'));
  art = join(root, 'art');
  replaced = join(root, 'replaced');
  await mkdir(art);
  process.env.ART_FOLDER = art;
  process.env.OUTPUT_FOLDER = root;
  originals = {
    'large.jpg': await plain(3000, 1500, 'jpeg'),
    'fine.jpg': await plain(1000, 1000, 'jpeg'),
    'wide.png': await plain(2000, 2000, 'png'),
    'moving.gif': await animation(),
    'small.png': await plain(300, 300, 'png'),
    'broken.jpg': Buffer.from('<html>busy</html>'),
  };
  originals['album.png'] = originals['small.png'];
  for (const [file, bytes] of Object.entries(originals))
    await writeFile(join(art, file), bytes);
  await mkdir(join(root, 'music'));
  await writeFile(join(root, 'music', 'cover.png'), originals['album.png']);
  ({ shrinkAllArt } = await import('../modules/shrinkArt.js'));
  ({ updateWriteSource } = await import('../modules/write.js'));
});
after(() => rm(root, { recursive: true, force: true }));

test('all art fits in 1200 by 1200, without GIF or PNG', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const result = await shrinkAllArt(true);
  assert.equal(result.replaced, 5);
  assert.equal(result.failed, 1);
  assert.match(warn.mock.calls[0].arguments[0], /broken\.jpg/);
  assert.deepEqual((await readdir(art)).sort(), [
    'album.webp',
    'broken.jpg',
    'fine.jpg',
    'large.jpg',
    'moving.webp',
    'small.webp',
    'wide.webp',
  ]);
  const sizeOf = async file => {
    const { width, height, format } = await sharp(
      await read(art, file),
    ).metadata();
    return [width, height, format];
  };
  assert.deepEqual(await sizeOf('large.jpg'), [1200, 600, 'jpeg']);
  assert.deepEqual(await sizeOf('wide.webp'), [1200, 1200, 'webp']);
  assert.deepEqual(await sizeOf('small.webp'), [300, 300, 'webp']);
  assert.deepEqual(await read(art, 'fine.jpg'), originals['fine.jpg']);
});

test('WebP has the same pixels, and only the first frame of an animation', async () => {
  const pixels = bytes => sharp(bytes).removeAlpha().raw().toBuffer();
  assert.deepEqual(
    await pixels(await read(art, 'small.webp')),
    await pixels(originals['small.png']),
  );
  const moving = await read(art, 'moving.webp');
  assert.equal((await sharp(moving).metadata()).pages ?? 1, 1);
  const [red, green, blue] = await pixels(moving);
  assert.ok(red > 200 && green < 50 && blue < 50);
});

test('what was replaced is kept as it was', async () => {
  const kept = await readdir(replaced);
  assert.deepEqual(kept.sort(), [
    'album.png',
    'large.jpg',
    'moving.gif',
    'small.png',
    'wide.png',
  ]);
  for (const file of kept)
    assert.deepEqual(await read(replaced, file), originals[file]);
});

test('a copy in the album folder goes along', async () => {
  updateWriteSource(new Map([['album', join(root, 'music')]]), true);
  assert.deepEqual(await readdir(join(root, 'music')), ['cover.webp']);
});

test('another run has nothing left to do', async t => {
  t.mock.method(console, 'warn', () => {});
  assert.equal((await shrinkAllArt(true)).replaced, 0);
  assert.equal((await readdir(replaced)).length, 5);
});

test('other art by the same name is kept next to what is there', async () => {
  const { keepReplaced } = await import('../modules/write.js');
  await keepReplaced('small.png', originals['small.png']);
  assert.ok(!(await readdir(replaced)).includes('small.2.png'));
  await keepReplaced('small.png', originals['wide.png']);
  assert.deepEqual(await read(replaced, 'small.2.png'), originals['wide.png']);
  assert.deepEqual(await read(replaced, 'small.png'), originals['small.png']);
});
