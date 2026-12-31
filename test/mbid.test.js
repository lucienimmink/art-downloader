import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { findInMusic, printMbid, searchMusicBrainz } from '../modules/mbid.js';
import { parseMusicFile } from '../modules/read.js';

const file = fileURLToPath(new URL('./node-music.v2.json', import.meta.url));
const music = parseMusicFile(await readFile(file, 'utf8'));
const realFetch = globalThis.fetch;
const { MUSIC_FILE } = process.env;

afterEach(() => {
  globalThis.fetch = realFetch;
  if (MUSIC_FILE === undefined) delete process.env.MUSIC_FILE;
  else process.env.MUSIC_FILE = MUSIC_FILE;
});

const offline = () => {
  globalThis.fetch = async () => assert.fail('MusicBrainz was not expected');
};
const run = async (...args) => {
  const lines = [];
  const code = await printMbid(args, line => lines.push(line));
  return { code, text: lines.join('\n') };
};

test('finds an artist without minding case, accents or The', () => {
  const gathering = {
    artist: 'The Gathering',
    mbid: '5f5e87f9-9eca-44b9-97c6-34694b44a9a1',
  };
  assert.deepEqual(findInMusic(music, 'gathering'), [gathering]);
  assert.deepEqual(findInMusic(music, 'THE GÁTHERING'), [gathering]);
  assert.deepEqual(
    findInMusic(music, 'Anneke').map(({ artist }) => artist),
    ['Anneke van Giersbergen'],
  );
  assert.deepEqual(findInMusic(music, 'Nobody'), []);
});

test('finds an album by any of its artists, or the key of its art', () => {
  const [album] = findInMusic(music, 'Danny Cavanagh', 'in parallel');
  assert.equal(album.mbid, '7c6b5a49-3827-4615-a0f9-e8d7c6b5a493');
  assert.deepEqual(findInMusic(music, 'The Gathering', 'Live in Tilburg'), [
    {
      artist: 'The Gathering',
      album: 'Live in Tilburg',
      year: '2010',
      mbid: '',
      key: 'f0e1d2c3b4a59687',
    },
  ]);
  assert.deepEqual(findInMusic(music, 'Danny Cavanagh', 'Afterwords'), []);
});

test('prints that of the music file, without asking MusicBrainz', async () => {
  process.env.MUSIC_FILE = file;
  offline();
  const { code, text } = await run('The Gathering', 'Afterwords');
  assert.equal(code, 0);
  assert.match(text, /286cb9bf-e3f0-4a14-a180-7d86f7e51147/);
});

test('searches MusicBrainz for what has no MBID in the music file', async () => {
  process.env.MUSIC_FILE = file;
  let asked;
  globalThis.fetch = async url => {
    asked = new URL(url);
    return Response.json({
      artists: [{ id: 'the-mbid', name: 'Danny Cavanagh', country: 'GB' }],
    });
  };
  const { code, text } = await run('Danny Cavanagh');
  assert.equal(code, 0);
  assert.equal(asked.pathname, '/ws/2/artist');
  assert.match(text, /none/);
  assert.match(text, /the-mbid/);
});

test('gives the editions of an album', async () => {
  let asked;
  globalThis.fetch = async url => {
    asked = new URL(url);
    return Response.json({
      releases: [
        {
          id: 'release-id',
          title: 'Say "Yes"',
          date: '2001-03-12',
          country: 'NL',
          'track-count': 8,
          media: [{ format: 'CD' }, { format: 'CD' }],
          'artist-credit': [{ name: 'A', joinphrase: ' & ' }, { name: 'B' }],
        },
      ],
    });
  };
  assert.deepEqual(await searchMusicBrainz('A', 'Say "Yes"'), [
    {
      artist: 'A & B',
      album: 'Say "Yes"',
      year: '2001',
      about: 'NL, CD, 8 tracks',
      mbid: 'release-id',
    },
  ]);
  assert.equal(
    asked.searchParams.get('query'),
    'release:"Say \\"Yes\\"" AND artist:"A"',
  );
});

test('says so when nothing is found, or MusicBrainz is away', async () => {
  process.env.MUSIC_FILE = '/nowhere.json';
  globalThis.fetch = async () => Response.json({ artists: [] });
  const nothing = await run('Nobody');
  assert.equal(nothing.code, 1);
  assert.match(nothing.text, /Music file not read/);
  assert.match(nothing.text, /Nothing found/);
  globalThis.fetch = async () => new Response('', { status: 500 });
  const away = await run('Nobody');
  assert.equal(away.code, 1);
  assert.match(away.text, /HTTP 500/);
});

test('explains itself without an artist', async () => {
  offline();
  for (const args of [[], [' '], ['a', 'b', 'c'], ['a', '']]) {
    const { code, text } = await run(...args);
    assert.equal(code, 2);
    assert.match(text, /Usage/);
  }
});
