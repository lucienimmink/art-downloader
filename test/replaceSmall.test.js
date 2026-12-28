import { test, before, after, beforeEach } from 'node:test';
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

const realFetch = globalThis.fetch;
let root;
let art;
let modules;

// a cover: a light half on a dark ground, `angle` turns it into another one
const cover = (size, fileType, angle = 0) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="${size}" height="${size}"><path fill="#234" d="M0 0h10v10H0z"/><path fill="#fc8" transform="rotate(${angle} 5 5)" d="M0 0h10v4H0z"/></svg>`,
    ),
  )
    .toFormat(fileType)
    .toBuffer();
const png = (size, angle) => cover(size, 'png', angle);
const gif = (size, angle) => cover(size, 'gif', angle);

const album = { artist: 'Opeth', album: 'Damnation' };
const DEEZER = 'https://cdn.example.test/deezer.png';
const LASTFM = 'https://lastfm.example.test/i/u/300x300/abc.png';
const ORIGINAL = 'https://lastfm.example.test/i/u/abc.png';

// what the providers and image servers have
const serve = ({ archive, deezer, lastfm, images = {} }) => {
  const requested = [];
  globalThis.fetch = async (resource, { method = 'GET' } = {}) => {
    const url = String(resource);
    requested.push(`${method} ${url}`);
    if (url.startsWith('https://coverartarchive.org/') && archive)
      return Response.json({ images: [{ types: ['Front'], image: archive }] });
    if (url.startsWith('https://api.deezer.com/') && deezer)
      return Response.json({ data: [{ cover_xl: deezer }], total: 1 });
    if (url.startsWith('https://ws.audioscrobbler.com/') && lastfm)
      return Response.json({ album: { image: [{ '#text': lastfm }] } });
    if (images[url])
      return new Response(method === 'HEAD' ? null : images[url]);
    return new Response(null, { status: 404 });
  };
  return requested;
};

let count = 0;
// an album of its own for each test: the program remembers the files it knows
const withArt = async (bytes, fileType = 'png') => {
  const id = `album-${++count}`;
  await modules.write.writeBlob(id, new Response(bytes), `x.${fileType}`);
  return id;
};
const run = async id => {
  const small = await modules.replace.findSmallArt(
    new Map([[id, { ...album, mbid: id }]]),
  );
  return modules.replace.replaceSmallArt(small, true);
};
const filesOf = async id =>
  (await readdir(art)).filter(file => file.startsWith(`${id}.`));

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'art-downloader-test-'));
  art = join(root, 'art');
  await mkdir(art);
  process.env.ART_FOLDER = art;
  process.env.OUTPUT_FOLDER = root;
  process.env.LASTFMAPIKEY = 'test';
  modules = {
    replace: await import('../modules/replaceSmall.js'),
    write: await import('../modules/write.js'),
    lastfm: await import('../modules/providers/album/lastfm.js'),
  };
});
beforeEach(() => serve({}));
after(async () => {
  globalThis.fetch = realFetch;
  await rm(root, { recursive: true, force: true });
});

test('small art is replaced by larger art, whatever its type was', async () => {
  const id = await withArt(await gif(300), 'gif');
  serve({ deezer: DEEZER, images: { [DEEZER]: await png(1000) } });
  assert.deepEqual(await run(id), new Map([[id, DEEZER]]));
  assert.deepEqual(await filesOf(id), [`${id}.png`]);
  assert.deepEqual(await readFile(join(art, `${id}.png`)), await png(1000));
});

test('larger art is left alone, and not looked up', async () => {
  const id = await withArt(await png(301));
  const requested = serve({
    deezer: DEEZER,
    images: { [DEEZER]: await png(1000) },
  });
  assert.equal((await run(id)).size, 0);
  assert.deepEqual(requested, []);
});

test('small art stays when no provider has larger', async () => {
  const id = await withArt(await png(300));
  const requested = serve({
    deezer: DEEZER,
    lastfm: LASTFM,
    images: { [DEEZER]: await png(300), [LASTFM]: await png(300) },
  });
  assert.equal((await run(id)).size, 0);
  assert.deepEqual(await readFile(join(art, `${id}.png`)), await png(300));
  assert.ok(!requested.includes(`GET ${LASTFM}`));
  assert.ok(!(await readdir(art)).some(file => file.startsWith('.new-')));
});

test('the next provider is asked when one has something useless', async () => {
  const id = await withArt(await png(300));
  const page = 'https://archive.example.test/page.jpg';
  serve({
    archive: page,
    deezer: DEEZER,
    lastfm: LASTFM,
    images: {
      [page]: Buffer.from('<html>busy</html>'),
      [DEEZER]: await png(250),
      [ORIGINAL]: await png(1200),
    },
  });
  assert.deepEqual(await run(id), new Map([[id, ORIGINAL]]));
});

test('it looks on past art that is only a bit larger', async () => {
  const id = await withArt(await png(300));
  serve({
    deezer: DEEZER,
    lastfm: LASTFM,
    images: { [DEEZER]: await png(500), [ORIGINAL]: await png(1200) },
  });
  assert.deepEqual(await run(id), new Map([[id, ORIGINAL]]));
  const other = await withArt(await png(300));
  serve({ deezer: DEEZER, images: { [DEEZER]: await png(500) } });
  assert.deepEqual(await run(other), new Map([[other, DEEZER]]));
});

test("Last.fm's original is used only when it is there", async () => {
  serve({ images: { [ORIGINAL]: await png(1200) } });
  assert.equal(await modules.lastfm.largest(LASTFM), ORIGINAL);
  serve({});
  assert.equal(await modules.lastfm.largest(LASTFM), LASTFM);
});

test('a copy in the album folder goes along, a cover of your own does not', async () => {
  const [copied, own] = [
    await withArt(await gif(300), 'gif'),
    await withArt(await gif(300), 'gif'),
  ];
  const folders = new Map();
  for (const id of [copied, own]) {
    folders.set(id, join(root, `music-${id}`));
    await mkdir(folders.get(id));
  }
  await writeFile(join(folders.get(copied), 'cover.gif'), await gif(300));
  await writeFile(join(folders.get(own), 'cover.gif'), await gif(299));
  serve({ deezer: DEEZER, images: { [DEEZER]: await png(1000) } });
  await run(copied);
  await run(own);
  modules.write.updateWriteSource(folders, true);
  assert.deepEqual(await readdir(folders.get(copied)), ['cover.png']);
  assert.deepEqual(await readdir(folders.get(own)), ['cover.gif']);
});

test('a cover is never replaced by another one', async () => {
  const id = await withArt(await png(300));
  serve({ deezer: DEEZER, images: { [DEEZER]: await png(1000, 90) } });
  assert.equal((await run(id)).size, 0);
  assert.deepEqual(await readFile(join(art, `${id}.png`)), await png(300));
});
