import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let artFolder;
let fetchModule;
const realFetch = globalThis.fetch;

before(async () => {
  artFolder = await mkdtemp(join(tmpdir(), 'art-downloader-test-'));
  // write.js reads ART_FOLDER when it loads
  process.env.ART_FOLDER = artFolder;
  delete process.env.LASTFMAPIKEY;
  fetchModule = await import('../modules/fetch.js');
});

after(async () => {
  globalThis.fetch = realFetch;
  await rm(artFolder, { recursive: true, force: true });
});

test('an album without an ID is searched by name and named after its key', async () => {
  const requested = [];
  const coverUrl = 'https://cdn.example.test/cover/1000x1000.jpg';
  globalThis.fetch = async url => {
    requested.push(String(url));
    if (String(url).startsWith('https://api.deezer.com/search/album')) {
      return Response.json({ data: [{ cover_xl: coverUrl }], total: 1 });
    }
    if (String(url) === coverUrl) {
      return new Response(new Uint8Array([0xff, 0xd8, 0xff]));
    }
    return new Response('', { status: 404 });
  };

  const key = 'The Gathering|||Live in Tilburg';
  const { mBIDToUrlMapForAlbums, albumsWithoutArt, foundByName } =
    await fetchModule.getArtForAlbums(
      new Map([[key, null]]),
      false,
      true,
      new Map([[key, 'f0e1d2c3b4a59687']]),
    );

  assert.equal(albumsWithoutArt.size, 0);
  assert.deepEqual(foundByName, new Map([[key, coverUrl]]));
  assert.deepEqual(
    mBIDToUrlMapForAlbums,
    new Map([['f0e1d2c3b4a59687', coverUrl]]),
  );
  assert.ok(!requested.some(url => url.includes('coverartarchive')));
  const search = decodeURIComponent(requested[0]);
  assert.match(search, /artist:"The Gathering"/);
  assert.match(search, /album:"Live in Tilburg"/);

  await fetchModule.downloadImageForMBIDs(mBIDToUrlMapForAlbums, true);
  assert.deepEqual(await readdir(artFolder), ['f0e1d2c3b4a59687.jpg']);
});

test('a downloaded file matches its whole name, not part of it', async () => {
  const { isAlreadyDownloaded } = await import('../modules/write.js');
  assert.equal(await isAlreadyDownloaded('f0e1d2c3b4a59687'), true);
  assert.equal(await isAlreadyDownloaded('f0e1d2c3'), false);
  assert.equal(await isAlreadyDownloaded('2c3b4a59687'), false);
});
