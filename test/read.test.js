import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FORMAT_1_MESSAGE,
  parseMusicFile,
  populateAlbumKeyMap,
  populateAlbumMap,
  populateAlbumPathMap,
  populateArtistMap,
  readJSON,
  readOutputfile,
} from '../modules/read.js';

const music = parseMusicFile(
  await readFile(new URL('./node-music.v2.json', import.meta.url), 'utf8'),
);

test('artist map: name → mbid, null without one, no Various Artists', () => {
  const map = populateArtistMap(music);
  assert.deepEqual(
    map,
    new Map([
      ['The Gathering', '5f5e87f9-9eca-44b9-97c6-34694b44a9a1'],
      ['Anneke van Giersbergen', '1f2e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b'],
      ['Danny Cavanagh', null],
      ['Lone Demo Band', null],
    ]),
  );
});

test('album map: credit|||title → { mbid }, null without one', () => {
  const map = populateAlbumMap(music);
  assert.equal(map.size, 5);
  assert.equal(
    map.get('The Gathering|||Afterwords'),
    JSON.stringify({ mbid: '286cb9bf-e3f0-4a14-a180-7d86f7e51147' }),
  );
  assert.equal(map.get('The Gathering|||Live in Tilburg'), null);
  assert.equal(
    map.get('Anneke van Giersbergen & Danny Cavanagh|||In Parallel'),
    JSON.stringify({ mbid: '7c6b5a49-3827-4615-a0f9-e8d7c6b5a493' }),
  );
});

test('album key map holds only albums without an ID', () => {
  assert.deepEqual(
    populateAlbumKeyMap(music),
    new Map([['The Gathering|||Live in Tilburg', 'f0e1d2c3b4a59687']]),
  );
});

test('path map: album mbid or album key → folder', () => {
  const map = populateAlbumPathMap(music, '/music');
  assert.deepEqual(
    map,
    new Map([
      [
        '286cb9bf-e3f0-4a14-a180-7d86f7e51147',
        '/music/The Gathering/The Gathering - Afterwords {2013-Album}',
      ],
      ['f0e1d2c3b4a59687', '/music/The Gathering/Live in Tilburg'],
      ['7c6b5a49-3827-4615-a0f9-e8d7c6b5a493', '/music/Anneke/In Parallel'],
      [
        '4d3c2b1a-0f9e-48d7-b6a5-948372615a0b',
        '/music/Various Artists/Dutch Metal Anthology',
      ],
      ['8e7d6c5b-4a39-4281-9f0e-1d2c3b4a5968', '/music'],
    ]),
  );
});

test('folder "" gives SOURCE_BASE without a trailing //', () => {
  for (const base of ['/music', '/music/']) {
    const path = populateAlbumPathMap(music, base).get(
      '8e7d6c5b-4a39-4281-9f0e-1d2c3b4a5968',
    );
    assert.equal(path, base);
    assert.ok(!path.endsWith('//'));
  }
  assert.equal(
    populateAlbumPathMap(music, '/music/').get(
      '7c6b5a49-3827-4615-a0f9-e8d7c6b5a493',
    ),
    '/music/Anneke/In Parallel',
  );
});

test('a split album gives one path, the parent folder', () => {
  const paths = [...populateAlbumPathMap(music, '/music').values()];
  const anthology = paths.filter(path => path.includes('Dutch Metal'));
  assert.deepEqual(anthology, ['/music/Various Artists/Dutch Metal Anthology']);
});

test('a format 1 file is refused', () => {
  const format1 = JSON.stringify([{ album: 'Afterwords', artist: 'X' }]);
  assert.throws(() => parseMusicFile(format1), { message: FORMAT_1_MESSAGE });
  assert.equal(
    FORMAT_1_MESSAGE,
    'This is a format 1 music file; art-downloader 2 needs scanner.py 3 or later',
  );
  assert.throws(() => parseMusicFile('{"version": 3}'), /format 3/);
});

test('readJSON and readOutputfile respect OUTPUT_FOLDER', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'art-downloader-read-'));
  const previous = process.env.OUTPUT_FOLDER;
  process.env.OUTPUT_FOLDER = dir;
  try {
    const payload = JSON.stringify({ 'The Gathering': 'mbid-1' });
    await writeFile(join(dir, 'artists.json'), payload, 'utf8');
    assert.equal(await readJSON('artists'), payload);
    assert.equal(await readOutputfile('artists'), payload);
    assert.equal(await readJSON('missing'), '{}');
  } finally {
    if (previous === undefined) delete process.env.OUTPUT_FOLDER;
    else process.env.OUTPUT_FOLDER = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
