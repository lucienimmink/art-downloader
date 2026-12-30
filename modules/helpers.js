import { styleText } from 'node:util';
import {
  readJSON,
  populateMap,
  populateAlbumKeyMap,
  removeDeletedEntriesFromCacheMap,
  thumbnailIds,
} from './read.js';
import {
  getArtForArtists,
  downloadImageForMBIDs,
  getArtForAlbums,
} from './fetch.js';
import { findSmallArt, replaceSmallArt } from './replaceSmall.js';
import { writeMap, updateWriteSource, writeStatus } from './write.js';

export const asyncForEach = async (array, callback) => {
  const configuredLimit = Number.parseInt(
    process.env.ART_DOWNLOADER_CONCURRENCY || '8',
    10,
  );
  const limit =
    Number.isFinite(configuredLimit) && configuredLimit > 0
      ? configuredLimit
      : 8;
  let index = 0;

  const worker = async () => {
    while (index < array.length) {
      const currentIndex = index++;
      await callback(array[currentIndex], currentIndex, array);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(limit, array.length) }, worker),
  );
};

export const sleep = milliseconds => {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
};

const cleanCacheMap = (map, cache) => {
  const cachedMap = new Map(Object.entries(JSON.parse(cache)));
  removeDeletedEntriesFromCacheMap(map, cachedMap);
  return cachedMap;
};
const readData = async (data, type, print = true) => {
  const map = populateMap(data, type);
  if (print) console.log(`\tFound: ${styleText('green', map.size.toString())}`);

  const cache = await readJSON(type);
  const cachedMap = cleanCacheMap(map, cache);
  if (print)
    console.log(`\tCached: ${styleText('green', cachedMap.size.toString())}`);

  // MBIDs from the music file win; the cache fills in the rest
  const merged = new Map([...map, ...cachedMap]);
  map.forEach((value, key) => {
    if (value) merged.set(key, value);
  });
  return { map: merged, cachedMap };
};
/*
  What art is named after → whether it is of an artist. Besides the IDs in the
  music file, that is what the cache knows for an artist or album without one.
*/
export const artIds = async music => {
  const ids = thumbnailIds(music);
  const add = (id, isArtist) => {
    if (id && !ids.has(id)) ids.set(id, isArtist);
  };
  const { map: artists } = await readData(music, 'artists', false);
  artists.forEach(mbid => add(mbid, true));
  const { map: albums } = await readData(music, 'albums', false);
  albums.forEach(json => add(json && JSON.parse(json)?.mbid, false));
  return ids;
};
/*
  The names of all art that belongs to the music file: the above, and the key
  of an album that got an MBID, as long as there is no art by that MBID.
  there: the names of the art there is
*/
export const usedArtNames = async (music, there) => {
  const names = new Set([
    ...(await artIds(music)).keys(),
    ...Object.keys(music.artists),
  ]);
  for (const [key, { mbid }] of Object.entries(music.albums))
    if (mbid && !there.has(mbid.toLowerCase())) names.add(key);
  return new Set([...names].map(name => name.toLowerCase()));
};
// in turbo mode only entries that are not cached yet are processed
const newEntries = (map, cachedMap) =>
  new Map([...map].filter(([key]) => !cachedMap.get(key)));

const handleArtists = async (data, isTurbo = false, daemonMode = false) => {
  const { map, cachedMap } = await readData(data, 'artists', !daemonMode);
  await writeMap(map, 'artists');
  const { mBIDToUrlMap, artistsWithoutArt } = await getArtForArtists(
    isTurbo ? newEntries(map, cachedMap) : map,
    isTurbo,
    daemonMode,
  );
  if (mBIDToUrlMap.size !== 0) {
    if (!daemonMode)
      console.log(
        `\tDownload: ${styleText('green', mBIDToUrlMap.size.toString())}`,
      );
    await downloadImageForMBIDs(mBIDToUrlMap, daemonMode);
  }
  if (artistsWithoutArt.size !== 0 && !daemonMode) {
    if (!daemonMode)
      console.log(
        `\tWithout art: ${styleText('red', artistsWithoutArt.size.toString())}`,
      );
  }
  await writeMap(artistsWithoutArt, 'artists-without-art');
};

// MBID or album key → what its art is looked up by
const albumsById = (map, albumKeys) => {
  const albums = new Map();
  map.forEach((json, key) => {
    const mbid = (json && JSON.parse(json)?.mbid) || '';
    const id = mbid || albumKeys.get(key);
    const [artist, album] = key.split('|||');
    if (id) albums.set(id, { artist, album, mbid });
  });
  return albums;
};

const handleAlbums = async (data, isTurbo = false, daemonMode = false) => {
  const { map, cachedMap } = await readData(data, 'albums', !daemonMode);
  await writeMap(map, 'albums');
  const albumKeys = populateAlbumKeyMap(data);
  // before new art comes in: that was looked up just now
  const small = isTurbo
    ? new Map()
    : await findSmallArt(albumsById(map, albumKeys));
  const { mBIDToUrlMapForAlbums, albumsWithoutArt, foundByName } =
    await getArtForAlbums(
      isTurbo ? newEntries(map, cachedMap) : map,
      isTurbo,
      daemonMode,
      albumKeys,
    );
  if (foundByName.size !== 0) {
    // keep the URLs of albums without an ID, so a later run doesn't search again
    foundByName.forEach((url, key) =>
      map.set(key, JSON.stringify({ mbid: '', url })),
    );
    await writeMap(map, 'albums');
  }
  if (mBIDToUrlMapForAlbums.size !== 0) {
    if (!daemonMode)
      console.log(
        `\tDownload: ${styleText('green', mBIDToUrlMapForAlbums.size.toString())}`,
      );
    await downloadImageForMBIDs(mBIDToUrlMapForAlbums, daemonMode);
  }
  if (small.size !== 0) {
    if (!daemonMode)
      console.log(
        `\tSmall art, looking for larger: ${styleText('green', small.size.toString())}`,
      );
    const replaced = await replaceSmallArt(small, daemonMode);
    if (!daemonMode)
      console.log(
        `\tReplaced by larger art: ${styleText('green', replaced.size.toString())}`,
      );
    albumKeys.forEach((id, key) => {
      const url = replaced.get(id);
      if (url) map.set(key, JSON.stringify({ mbid: '', url }));
    });
    if (replaced.size !== 0) await writeMap(map, 'albums');
  }
  if (albumsWithoutArt.size !== 0) {
    if (!daemonMode)
      console.log(
        `\tWithout art: ${styleText('red', albumsWithoutArt.size.toString())}`,
      );
  }
  await writeMap(albumsWithoutArt, 'albums-without-art');
};

const handleWriteSource = (paths, daemonMode = false) => {
  try {
    return updateWriteSource(paths, daemonMode);
  } catch (e) {
    console.error(e);
  }
};

export const handle = async (
  data,
  type,
  isTurbo = false,
  daemonMode = false,
) => {
  if (!daemonMode)
    console.log(
      `Handling ${styleText(
        'cyan',
        type.replace(/^\w/, c => c.toUpperCase()),
      )} ${isTurbo ? `in ${styleText('green', 'turbo')} mode` : ``}`,
    );
  if (daemonMode) writeStatus({ action: type });
  switch (type) {
    case 'artists':
      await handleArtists(data, isTurbo, daemonMode);
      break;
    case 'albums':
      await handleAlbums(data, isTurbo, daemonMode);
      break;
    case 'writeSource':
      const { map: paths } = await readData(data, 'path', false);
      handleWriteSource(paths, daemonMode);
      break;
    default:
      console.warn(`\tCannot handle type ${styleText('red', type)}`);
  }
};

const sorter = (aArtist, bArtist) => {
  if (aArtist < bArtist) return -1;
  if (aArtist > bArtist) return 1;
  return 0;
};

export const sortArtists = (a, b) => {
  const aArtist = a?.toLowerCase();
  const bArtist = b?.toLowerCase();
  return sorter(aArtist, bArtist);
};
export const sortAlbums = (a, b) => {
  const aArtist = a.split('|||')[0]?.toLowerCase();
  const bArtist = b.split('|||')[0]?.toLowerCase();
  return sorter(aArtist, bArtist);
};
