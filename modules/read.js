import * as fs from 'node:fs/promises';
import { styleText } from 'node:util';

const { MUSIC_FILE, SOURCE_BASE } = process.env;

export const readMusicFile = async () => {
  return await fs.readFile(MUSIC_FILE || `src/node-music.json`, 'utf8');
};

export const readOutputfile = async (type, filter = '') => {
  const data = await fs.readFile(`output/${type}.json`, 'utf8');
  if (filter === 'unknown') {
    const list = JSON.parse(data);
    const albums = Object.keys(list);
    const unknown = albums.filter(key => {
      return (
        JSON.parse(list[key])?.url === '' && JSON.parse(list[key])?.mbid !== ''
      );
    });
    const unkownAlbums = new Map();
    unknown.forEach(id => {
      unkownAlbums.set(id, list[id]);
    });
    return JSON.stringify(Object.fromEntries(unkownAlbums));
  }
  return data;
};

export const readJSON = async type => {
  try {
    return await fs.readFile(`output/${type}.json`, 'utf8');
  } catch (error) {
    return '{}';
  }
};

export const populateArtistMap = data => {
  const map = new Map();
  for (const line of JSON.parse(data)) {
    extractArtistFromLine(line, map);
  }
  if (map.has(null)) {
    map.delete(null);
  }
  return map;
};

export const populateAlbumMap = data => {
  const map = new Map();
  for (const line of JSON.parse(data)) {
    extractAlbumFromLine(line, map);
  }
  if (map.has(null)) {
    map.delete(null);
  }
  return map;
};

export const populateAlbumPathMap = data => {
  const map = new Map();
  for (const line of JSON.parse(data)) {
    extractAlbumPathFromLine(line, map);
  }
  if (map.has(null)) {
    map.delete(null);
  }
  if (map.has('')) {
    map.delete('');
  }
  if (map.has(undefined)) {
    map.delete(undefined);
  }
  return map;
};

export const populateMap = (data, type) => {
  switch (type) {
    case 'artists':
      return populateArtistMap(data);
    case 'albums':
      return populateAlbumMap(data);
    case 'path':
      return populateAlbumPathMap(data);
    default:
      console.warn(`\tCannot handle type ${styleText('red', type)}`);
  }
};

export const removeDeletedEntriesFromCacheMap = (map, cache) => {
  Array.from(cache.keys()).forEach(key => {
    if (!map.has(key)) {
      cache.delete(key);
    }
  });
};

const isKnown = value => value !== null && value !== undefined && value !== '';

const addArtist = (map, name, mbid = null) => {
  if (!isKnown(name)) return;
  // keep an already known MBID; only fill in what is missing
  if (!isKnown(map.get(name))) map.set(name, isKnown(mbid) ? mbid : null);
};

const extractArtistFromLine = (
  {
    albumartist,
    artist,
    artists,
    albumartists,
    artistmbid,
    artistmbids,
    albumartistmbids,
  },
  map,
) => {
  const artistList = Array.isArray(artists) ? artists : [];
  const albumArtistList = Array.isArray(albumartists) ? albumartists : [];
  const artistMBIDs = Array.isArray(artistmbids) ? artistmbids : [];
  const albumArtistMBIDs = Array.isArray(albumartistmbids)
    ? albumartistmbids
    : [];

  artistList.forEach((name, i) => addArtist(map, name, artistMBIDs[i]));
  albumArtistList.forEach((name, i) =>
    addArtist(map, name, albumArtistMBIDs[i]),
  );
  // artistmbid belongs to `artist` only when there is a single artist
  addArtist(map, artist, artistList.length <= 1 ? artistmbid : null);
  addArtist(map, albumartist);
};
const extractAlbumFromLine = ({ albumartist, artist, album }, map) => {
  map.set(`${albumartist || artist}|||${album}`, null);
};
const extractAlbumPathFromLine = ({ path, albummbid }, map) => {
  if (!SOURCE_BASE) {
    console.warn(
      `\t${styleText('red', 'SOURCE_BASE')} not set, see ${styleText('yellow', 'README.md')}`,
    );
    process.exit(1);
  }
  map.set(
    albummbid,
    `${SOURCE_BASE}${path.substring(0, path.lastIndexOf('/'))}`,
  );
};
