import * as fs from 'node:fs/promises';
import { styleText } from 'node:util';

// MusicBrainz' own ID for "Various Artists"; it has no art
export const VARIOUS_ARTISTS_MBID = '89ad4ac3-39f7-470e-963a-56509c546377';

export const FORMAT_1_MESSAGE =
  'This is a format 1 music file; art-downloader 2 needs scanner.py 3 or later';

const outputFolder = () => process.env.OUTPUT_FOLDER || './output';

export const readMusicFile = async () => {
  return await fs.readFile(
    process.env.MUSIC_FILE || `src/node-music.v2.json`,
    'utf8',
  );
};

export const parseMusicFile = text => {
  const music = JSON.parse(text);
  if (Array.isArray(music)) throw new Error(FORMAT_1_MESSAGE);
  if (music?.version !== 2) {
    throw new Error(
      `Unsupported music file format ${music?.version}; art-downloader 2 reads format 2 from scanner.py 3 or later`,
    );
  }
  return music;
};

export const readOutputfile = async (type, filter = '') => {
  const data = await fs.readFile(`${outputFolder()}/${type}.json`, 'utf8');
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
    return await fs.readFile(`${outputFolder()}/${type}.json`, 'utf8');
  } catch (error) {
    return '{}';
  }
};

export const albumMapKey = ({ credit, title }) =>
  `${credit ?? ''}|||${title ?? ''}`;

// artist name → mbid, or null without one
export const populateArtistMap = music => {
  const map = new Map();
  for (const { name, mbid } of Object.values(music.artists ?? {})) {
    if (!name || mbid === VARIOUS_ARTISTS_MBID) continue;
    // two artists of one name: keep the one with an ID
    if (!map.get(name)) map.set(name, mbid || null);
  }
  return map;
};

// `credit|||title` → JSON.stringify({ mbid }), or null without one
export const populateAlbumMap = music => {
  const map = new Map();
  for (const album of Object.values(music.albums ?? {})) {
    const key = albumMapKey(album);
    const value = album.mbid ? JSON.stringify({ mbid: album.mbid }) : null;
    if (!map.get(key)) map.set(key, value);
  }
  return map;
};

// `credit|||title` → album key, for albums without mbid
export const populateAlbumKeyMap = music => {
  const map = new Map();
  for (const [albumKey, album] of Object.entries(music.albums ?? {})) {
    if (album.mbid) continue;
    const key = albumMapKey(album);
    if (!map.has(key)) map.set(key, albumKey);
  }
  return map;
};

// what art is named after → whether it is of an artist
export const thumbnailIds = music => {
  const ids = new Map();
  for (const [key, { mbid }] of Object.entries(music.albums ?? {}))
    ids.set(mbid || key, false);
  for (const { mbid } of Object.values(music.artists ?? {}))
    if (mbid && mbid !== VARIOUS_ARTISTS_MBID) ids.set(mbid, true);
  return ids;
};

export const joinSourcePath = (sourceBase, folder) =>
  folder ? `${sourceBase.replace(/\/+$/, '')}/${folder}` : sourceBase;

// album mbid (or album key without one) → folder of the album
export const populateAlbumPathMap = (
  music,
  sourceBase = process.env.SOURCE_BASE,
) => {
  if (!sourceBase) {
    console.warn(
      `\t${styleText('red', 'SOURCE_BASE')} not set, see ${styleText('yellow', 'README.md')}`,
    );
    process.exit(1);
  }
  const map = new Map();
  for (const [albumKey, album] of Object.entries(music.albums ?? {})) {
    if (typeof album.folder !== 'string') continue;
    map.set(album.mbid || albumKey, joinSourcePath(sourceBase, album.folder));
  }
  return map;
};

export const populateMap = (music, type) => {
  switch (type) {
    case 'artists':
      return populateArtistMap(music);
    case 'albums':
      return populateAlbumMap(music);
    case 'path':
      return populateAlbumPathMap(music);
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
