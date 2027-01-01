import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchArt } from '../modules/providers/album/itunes.js';

const realFetch = globalThis.fetch;
const realSetTimeout = globalThis.setTimeout;
// no waiting between the calls: that is not what is tested here
beforeEach(() => {
  globalThis.setTimeout = (callback, _, ...rest) =>
    realSetTimeout(callback, 0, ...rest);
});
after(() => {
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realSetTimeout;
});

const serve = (...albums) => {
  const requested = [];
  globalThis.fetch = async url => {
    requested.push(new URL(url));
    return Response.json({
      results: albums.map(([artistName, collectionName], index) => ({
        artistName,
        collectionName,
        artworkUrl100: `https://itunes.test/${index}.png/100x100bb.jpg`,
      })),
    });
  };
  return requested;
};
const cover = index => `https://itunes.test/${index}.png/1200x1200bb.jpg`;

test('iTunes is asked for the album, and gives its large cover', async () => {
  const requested = serve(['Simon & Garfunkel', 'Bookends']);
  assert.equal(
    await fetchArt({ artist: 'Simon and Garfunkel', album: 'Bookends' }),
    cover(0),
  );
  assert.equal(
    requested[0].searchParams.get('term'),
    'Simon and Garfunkel Bookends',
  );
});

test('the name itself goes before an edition of it', async () => {
  const album = { artist: 'Opeth', album: 'Blackwater Park' };
  const edition = ['Opeth', 'Blackwater Park (20th Anniversary Edition)'];
  serve(edition, ['Opeth', 'Blackwater Park']);
  assert.equal(await fetchArt(album), cover(1));
  serve(edition);
  assert.equal(await fetchArt(album), cover(0));
});

test('accents, punctuation and the kind of release do not matter', async () => {
  serve(['Björk', 'It’s Oh So Quiet - EP']);
  assert.equal(
    await fetchArt({ artist: 'Bjork', album: "It's Oh So Quiet" }),
    cover(0),
  );
});

test('another album or artist is not taken', async () => {
  serve(
    ['Pink Floyd', 'Wish You Were Here'],
    ['Pink Floyd', 'Animals (Live)'],
    ['Various Artists', 'Animals'],
  );
  await assert.rejects(
    fetchArt({ artist: 'Pink Floyd', album: 'Animals' }),
    /no art found/,
  );
});
