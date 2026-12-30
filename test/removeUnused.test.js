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

const mbid = digit => `${digit.repeat(8)}-0000-4000-8000-000000000000`;
const key = digit => digit.repeat(16);

const music = {
  version: 2,
  artists: {
    [key('1')]: { name: 'With ID', mbid: mbid('1') },
    [key('2')]: { name: 'Cached ID' },
    [key('3')]: { name: 'Uploaded' },
  },
  albums: {
    [key('a')]: { credit: 'A', title: 'With ID', mbid: mbid('a') },
    [key('b')]: { credit: 'A', title: 'Without ID' },
    [key('c')]: { credit: 'A', title: 'ID, no art by it', mbid: mbid('c') },
    [key('d')]: { credit: 'A', title: 'Cached ID' },
  },
};
const used = [
  `${mbid('1')}.jpg`,
  `${mbid('2')}.jpg`,
  `${key('3')}.jpg`,
  `${mbid('a')}.webp`,
  `${key('b')}.jpg`,
  `${key('c')}.jpg`,
  `${mbid('d')}.png`,
];
const unused = [
  `${key('a')}.jpg`, // there is art by its MBID
  `${mbid('e')}.jpg`,
  `${mbid('e')}.png`,
  `${key('f')}.webp`,
];
const other = ['Thumbs.db', `${mbid('e')} (2).jpg`, 'example.com_a.jpg'];

let root;
let art;
let removed;
let removeUnusedArt;

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'art-downloader-test-'));
  art = join(root, 'art');
  removed = join(root, 'removed');
  await mkdir(join(art, '400'), { recursive: true });
  await mkdir(removed);
  process.env.ART_FOLDER = art;
  process.env.OUTPUT_FOLDER = root;
  delete process.env.REMOVED_FOLDER;
  for (const file of [...used, ...unused, ...other])
    await writeFile(join(art, file), file);
  for (const name of [mbid('a'), mbid('e'), key('f')])
    await writeFile(join(art, '400', `${name}.webp`), 'small');
  await writeFile(join(art, '400', 'notes.txt'), 'mine');
  // removed by an earlier run, with other bytes
  await writeFile(join(removed, `${key('f')}.webp`), 'earlier');
  await writeFile(
    join(root, 'artists.json'),
    JSON.stringify({ 'Cached ID': mbid('2'), Gone: mbid('e') }),
  );
  await writeFile(
    join(root, 'albums.json'),
    JSON.stringify({
      'A|||Cached ID': JSON.stringify({ mbid: mbid('d') }),
      'A|||Gone': JSON.stringify({ mbid: mbid('e') }),
    }),
  );
  ({ removeUnusedArt } = await import('../modules/removeUnused.js'));
});
after(() => rm(root, { recursive: true, force: true }));

test('nothing is removed with an empty music file', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const nothing = { moved: 0, failed: 0, thumbnails: 0 };
  assert.deepEqual(
    await removeUnusedArt({ ...music, albums: {} }, true),
    nothing,
  );
  assert.deepEqual(
    await removeUnusedArt({ ...music, artists: {} }, true),
    nothing,
  );
  assert.equal(warn.mock.callCount(), 2);
});

test('unused art is moved, and all other files stay', async () => {
  assert.deepEqual(await removeUnusedArt(music, true), {
    moved: 4,
    failed: 0,
    thumbnails: 2,
  });
  assert.deepEqual(
    (await readdir(art)).sort(),
    ['400', ...used, ...other].sort(),
  );
  for (const file of unused.slice(0, 3))
    assert.equal(await readFile(join(removed, file), 'utf8'), file);
});

test('what an earlier run removed is kept', async () => {
  const read = file => readFile(join(removed, file), 'utf8');
  assert.equal(await read(`${key('f')}.webp`), 'earlier');
  assert.equal(await read(`${key('f')}.2.webp`), `${key('f')}.webp`);
});

test('thumbnails of unused art are deleted', async () => {
  assert.deepEqual((await readdir(join(art, '400'))).sort(), [
    `${mbid('a')}.webp`,
    'notes.txt',
  ]);
});

test('another run has nothing left to do', async () => {
  assert.equal((await removeUnusedArt(music, true)).moved, 0);
});

test('art that cannot be moved stays where it is', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { moveToRemoved } = await import('../modules/write.js');
  await rm(removed, { recursive: true });
  await writeFile(removed, 'a file in the way');
  await assert.rejects(moveToRemoved(used[0]));
  assert.ok((await readdir(art)).includes(used[0]));
  const { [key('b')]: _, ...albums } = music.albums;
  assert.deepEqual(await removeUnusedArt({ ...music, albums }, true), {
    moved: 0,
    failed: 1,
    thumbnails: 0,
  });
  assert.ok((await readdir(art)).includes(`${key('b')}.jpg`));
  assert.equal(warn.mock.callCount(), 1);
});
