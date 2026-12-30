import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { thumbnailIds, VARIOUS_ARTISTS_MBID } from '../modules/read.js';

let root;
let art;
let makeThumbnails;
let shrinkAllArt;
let toThumbnail;

const plain = (width, height, fileType = 'jpeg', background = '#234') =>
  sharp({ create: { width, height, channels: 3, background } })
    .toFormat(fileType)
    .toBuffer();
const describe = async bytes => {
  const { width, height, format } = await sharp(bytes).metadata();
  return [width, height, format];
};
const thumbnail = id => readFile(join(art, '400', `${id}.webp`));
const ids = new Map([
  ['cover', false],
  ['small', false],
  ['artist', true],
  ['double', false],
  ['broken', false],
  ['missing', false],
]);

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'art-downloader-test-'));
  art = join(root, 'art');
  await mkdir(art);
  process.env.ART_FOLDER = art;
  process.env.OUTPUT_FOLDER = root;
  for (const [file, bytes] of Object.entries({
    'cover.jpg': await plain(1200, 1200),
    'small.png': await plain(300, 200, 'png'),
    'artist.jpg': await plain(1000, 600),
    'double.jpg': await plain(500, 500),
    'double.png': await plain(500, 500, 'png'),
    'broken.jpg': '<html>busy</html>',
    'other.jpg': await plain(500, 500),
  }))
    await writeFile(join(art, file), bytes);
  ({ makeThumbnails, toThumbnail } = await import('../modules/thumbnails.js'));
  ({ shrinkAllArt } = await import('../modules/shrinkArt.js'));
});
after(() => rm(root, { recursive: true, force: true }));

test('art in the music file gets a square WebP of at most 400 pixels', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(await makeThumbnails(ids, true), {
    made: 3,
    there: 0,
    none: 2,
    failed: 1,
  });
  assert.match(warn.mock.calls[0].arguments[0], /broken/);
  assert.deepEqual((await readdir(join(art, '400'))).sort(), [
    'artist.webp',
    'cover.webp',
    'small.webp',
  ]);
  assert.deepEqual(await describe(await thumbnail('cover')), [
    400,
    400,
    'webp',
  ]);
  assert.deepEqual(await describe(await thumbnail('artist')), [
    400,
    400,
    'webp',
  ]);
  assert.deepEqual(await describe(await thumbnail('small')), [
    200,
    200,
    'webp',
  ]);
});

test('only art that was replaced gets a new thumbnail', async t => {
  t.mock.method(console, 'warn', () => {});
  assert.equal((await makeThumbnails(ids, true)).there, 3);
  const old = await thumbnail('cover');
  await writeFile(
    join(art, 'cover.jpg'),
    await plain(1200, 1200, 'jpeg', '#f00'),
  );
  const later = new Date(Date.now() + 1000);
  await utimes(join(art, 'cover.jpg'), later, later);
  const { made, there } = await makeThumbnails(ids, true);
  assert.deepEqual([made, there], [1, 2]);
  assert.notDeepEqual(await thumbnail('cover'), old);
});

test('a photo on its side is turned before it is cut', async () => {
  // red on the left; turned a quarter clockwise that is at the top
  const photo = await sharp(await plain(600, 600, 'png', '#00f'))
    .composite([
      { input: await plain(300, 600, 'png', '#f00'), left: 0, top: 0 },
    ])
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const { data, info } = await sharp(await toThumbnail(photo))
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixel = (x, y) =>
    data.subarray((y * info.width + x) * info.channels).subarray(0, 3);
  assert.ok(pixel(350, 50)[0] > 200);
  assert.ok(pixel(50, 350)[2] > 200);
});

test('shrinking art leaves the thumbnails alone', async t => {
  t.mock.method(console, 'warn', () => {});
  const old = await thumbnail('cover');
  await shrinkAllArt(true);
  assert.deepEqual(await thumbnail('cover'), old);
});

test('an artist without an MBID keeps the one of an earlier run', async () => {
  const { artIds } = await import('../modules/helpers.js');
  await writeFile(
    join(root, 'artists.json'),
    JSON.stringify({ Known: 'cached-mbid', Other: 'old-mbid', Gone: 'gone' }),
  );
  await writeFile(
    join(root, 'albums.json'),
    JSON.stringify({ 'Known|||One': JSON.stringify({ mbid: 'cached-album' }) }),
  );
  const music = {
    albums: { a1: { credit: 'Known', title: 'One' } },
    artists: { b1: { name: 'Known' }, b2: { name: 'Other', mbid: 'new-mbid' } },
  };
  const ids = await artIds(music);
  assert.equal(ids.get('cached-mbid'), true);
  assert.equal(ids.get('cached-album'), false);
  assert.equal(ids.get('a1'), false);
  assert.equal(ids.get('new-mbid'), true);
  assert.ok(!ids.has('gone'));
});

test('art is named after the MBID, or the key of an album without one', () => {
  const music = {
    albums: { a1: { mbid: 'album-mbid' }, a2: {} },
    artists: {
      b1: { mbid: 'artist-mbid' },
      b2: {},
      b3: { mbid: VARIOUS_ARTISTS_MBID },
    },
  };
  assert.deepEqual(
    [...thumbnailIds(music)],
    [
      ['album-mbid', false],
      ['a2', false],
      ['artist-mbid', true],
    ],
  );
});
