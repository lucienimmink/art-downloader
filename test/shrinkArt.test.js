import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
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

test('WebP without loss has some when it is over 1 MB', async t => {
  t.mock.method(console, 'warn', () => {});
  const { writeBlob } = await import('../modules/write.js');
  // noise can't be compressed without loss
  const raw = { width: 700, height: 700, channels: 3 };
  const noise = sharp(randomBytes(700 * 700 * 3), { raw });
  const heavy = await noise.clone().webp({ lossless: true }).toBuffer();
  const png = await noise.clone().png().toBuffer();
  const withLoss = await sharp(randomBytes(1200 * 1200 * 3), {
    raw: { width: 1200, height: 1200, channels: 3 },
  })
    .webp({ quality: 100 })
    .toBuffer();
  const MB = 1024 * 1024;
  assert.ok(heavy.length > MB && withLoss.length > MB);
  for (const [file, bytes] of Object.entries({
    'heavy.webp': heavy,
    'heavy-png.png': png,
    'loss.webp': withLoss,
    'pair.webp': heavy,
    'pair.jpg': await plain(500, 500, 'jpeg'),
  }))
    await writeBlob(file.split('.')[0], new Response(bytes), file);
  // as it was downloaded, or made by an earlier run
  assert.deepEqual(await read(art, 'heavy.webp'), heavy);

  assert.equal((await shrinkAllArt(true)).replaced, 4);
  for (const id of ['heavy', 'heavy-png', 'pair']) {
    const bytes = await read(art, `${id}.webp`);
    const { width, height, format } = await sharp(bytes).metadata();
    assert.deepEqual([width, height, format], [700, 700, 'webp']);
    assert.ok(bytes.length < MB, id);
  }
  assert.deepEqual(await read(replaced, 'heavy.webp'), heavy);
  // one that has loss would lose more every run
  assert.deepEqual(await read(art, 'loss.webp'), withLoss);
  assert.equal((await shrinkAllArt(true)).replaced, 0);
});

test('art with more than one file becomes one WebP', async t => {
  t.mock.method(console, 'warn', () => {});
  const { writeBlob } = await import('../modules/write.js');
  const files = {
    'two.jpg': await plain(500, 500, 'jpeg'),
    'two.png': await plain(300, 300, 'png'),
    'there.jpg': await plain(400, 400, 'jpeg'),
    'there.webp': await plain(400, 400, 'webp'),
    'larger.jpg': await plain(2000, 2000, 'jpeg'),
    'larger.webp': await plain(300, 300, 'webp'),
  };
  for (const [file, bytes] of Object.entries(files))
    await writeBlob(file.split('.')[0], new Response(bytes), file);
  const folder = join(root, 'two');
  await mkdir(folder);
  await writeFile(join(folder, 'cover.png'), files['two.png']);

  // writeBlob made larger.jpg fit; put the large one back
  await writeFile(join(art, 'larger.jpg'), files['larger.jpg']);
  assert.equal((await shrinkAllArt(true)).replaced, 5);
  const now = (await readdir(art)).filter(file =>
    /^(two|there|larger)\./.test(file),
  );
  assert.deepEqual(now.sort(), ['larger.webp', 'there.webp', 'two.webp']);
  const widthOf = async file =>
    (await sharp(await read(art, file)).metadata()).width;
  assert.equal(await widthOf('two.webp'), 500);
  assert.equal(await widthOf('larger.webp'), 1200);
  assert.deepEqual(await read(art, 'there.webp'), files['there.webp']);

  const kept = await readdir(replaced);
  assert.ok(!kept.includes('there.webp'));
  for (const file of Object.keys(files).filter(f => f !== 'there.webp'))
    assert.deepEqual(await read(replaced, file), files[file]);

  updateWriteSource(new Map([['two', folder]]), true);
  assert.deepEqual(await readdir(folder), ['cover.webp']);
  assert.equal((await shrinkAllArt(true)).replaced, 0);
});
