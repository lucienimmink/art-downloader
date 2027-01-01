import Table from 'cli-table';
import { styleText } from 'node:util';
import { fetchWithTimeout } from './fetchWithTimeout.js';
import { parseMusicFile, readMusicFile } from './read.js';

const API = 'https://musicbrainz.org/ws/2';
// how many answers of MusicBrainz to show
const LIMIT = 10;

export const USAGE = `Usage: pnpm mbid <artist> [album]

  pnpm mbid "The Gathering"
  pnpm mbid "The Gathering" Afterwords`;

// a name to compare by: without case, accents, punctuation or a leading The
export const plain = (name = '') =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^the /, '') || name.toLowerCase().trim();

// those with just this name, or else those with it as a part of their name
const matching = (list, nameOf, name) => {
  const wanted = plain(name);
  if (!wanted) return [];
  const exact = list.filter(item => plain(nameOf(item)) === wanted);
  return exact.length
    ? exact
    : list.filter(item => plain(nameOf(item)).includes(wanted));
};

/*
  The artists or albums of the music file with a name, each with its MBID;
  empty without one. An album without an MBID has the key its art is named
  after.
*/
export const findInMusic = (music, artist, album) => {
  const artists = music.artists ?? {};
  if (!album) {
    return matching(Object.values(artists), ({ name }) => name, artist).map(
      ({ name, mbid }) => ({ artist: name, mbid: mbid || '' }),
    );
  }
  const wanted = plain(artist);
  const by = Object.entries(music.albums ?? {})
    .map(([key, value]) => ({ key, ...value }))
    .filter(({ credit, artists: keys = [] }) =>
      [credit, ...keys.map(key => artists[key]?.name)].some(
        name => name && plain(name).includes(wanted),
      ),
    );
  return matching(by, ({ title }) => title, album).map(
    ({ key, credit, title, year, mbid }) => ({
      artist: credit,
      album: title,
      year: String(year || '').slice(0, 4),
      mbid: mbid || '',
      ...(!mbid && { key }),
    }),
  );
};

// a phrase in MusicBrainz's search
const phrase = text => `"${text.replace(/["\\]/g, '\\$&')}"`;

/*
  Searches MusicBrainz. The MBID of an album is that of a release: one of its
  editions, as in the music file and at the Cover Art Archive.
*/
export const searchMusicBrainz = async (artist, album) => {
  const type = album ? 'release' : 'artist';
  const query = album
    ? `release:${phrase(album)} AND artist:${phrase(artist)}`
    : `artist:${phrase(artist)}`;
  const params = new URLSearchParams({
    query,
    fmt: 'json',
    limit: String(LIMIT),
  });
  const response = await fetchWithTimeout(`${API}/${type}?${params}`, {
    timeout: 10_000,
    headers: { 'User-Agent': 'art-downloader', Accept: 'application/json' },
  });
  if (!response.ok)
    throw new Error(`MusicBrainz returned HTTP ${response.status}`);
  const json = await response.json();
  if (!album) {
    return (json.artists ?? []).map(
      ({ id, name, disambiguation, country }) => ({
        artist: name,
        about: [country, disambiguation].filter(Boolean).join(', '),
        mbid: id,
      }),
    );
  }
  return (json.releases ?? []).map(release => ({
    artist: (release['artist-credit'] ?? [])
      .map(({ name, joinphrase = '' }) => name + joinphrase)
      .join(''),
    album: release.title,
    year: release.date?.slice(0, 4) ?? '',
    about: [
      release.country,
      [...new Set((release.media ?? []).map(({ format }) => format))]
        .filter(Boolean)
        .join(' + '),
      release['track-count'] && `${release['track-count']} tracks`,
      release.disambiguation,
    ]
      .filter(Boolean)
      .join(', '),
    mbid: release.id,
  }));
};

const HEADS = {
  artist: 'Artist',
  album: 'Album',
  year: 'Year',
  about: 'About',
  mbid: 'MBID',
};

const toTable = (rows, columns) => {
  const table = new Table({ head: columns.map(column => HEADS[column]) });
  rows.forEach(row => table.push(columns.map(column => row[column] ?? '')));
  return table.toString();
};

const reasonOf = error =>
  error.name === 'AbortError' ? 'it did not answer in time' : error.message;

/*
  Prints the MBID of an artist, or of an album: that of the music file, which
  its art is named after, or else what MusicBrainz finds. Returns the exit
  code: 0 when there is an MBID.
*/
export const printMbid = async (args, log = console.log) => {
  const [artist, album] = args.map(text => text.trim());
  if (!artist || args.length > 2 || (args.length === 2 && !album)) {
    log(USAGE);
    return 2;
  }
  const columns = album ? ['artist', 'album', 'year'] : ['artist'];
  let found = [];
  try {
    found = findInMusic(parseMusicFile(await readMusicFile()), artist, album);
  } catch (error) {
    log(styleText('yellow', `Music file not read: ${error.message}\n`));
  }
  if (found.length) {
    log(styleText('green', 'In your music file:'));
    log(
      toTable(
        found.map(({ key, ...row }) => ({
          ...row,
          mbid: row.mbid || (key ? `none, art is named ${key}` : 'none'),
        })),
        [...columns, 'mbid'],
      ),
    );
    if (found.some(({ mbid }) => mbid)) return 0;
  }

  let online;
  try {
    online = await searchMusicBrainz(artist, album);
  } catch (error) {
    log(styleText('red', `Unable to search MusicBrainz: ${reasonOf(error)}`));
    return 1;
  }
  if (!online.length) {
    log(styleText('red', 'Nothing found at MusicBrainz'));
    return 1;
  }
  log(styleText('green', 'At MusicBrainz, the best match first:'));
  log(toTable(online, [...columns, 'about', 'mbid']));
  return 0;
};
