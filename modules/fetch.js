import ora from 'ora';
import { styleText } from 'node:util';
import { asyncForEach, sleep } from './helpers.js';
import { writeBlob, isAlreadyDownloaded, writeStatus } from './write.js';
import timeSpan from './hms.js';
import { largest } from './providers/album/lastfm.js';
import { fetchArtForArtist, fetchArtForAlbum } from './fetchArt.js';

const getDownloadRetryDelay = (retryAfter, attempt) => {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const retryAt = Number.isFinite(seconds)
      ? Date.now() + seconds * 1000
      : Date.parse(retryAfter);
    if (Number.isFinite(retryAt)) {
      return Math.min(Math.max(0, retryAt - Date.now()), 30_000);
    }
  }
  return 1000 * 2 ** attempt;
};

export const getArtForArtists = async (
  map,
  isTurbo = false,
  daemonMode = false,
) => {
  const mBIDToUrlMap = new Map();
  const artistsWithoutArt = new Map();
  const start = new Date().getTime();
  const percent = Math.ceil(map.size / 100);
  let count = 0;
  let fetched = 0;
  const spinner = daemonMode
    ? null
    : ora(
        `\tChecking cache and resolving URLs: ${styleText('green', map.size.toString())}`,
      ).start();
  await asyncForEach(Array.from(map.keys()), async key => {
    const mbid = map.get(key);
    const hasMBID = !!mbid;
    if (!hasMBID) {
      // Fanart.tv needs an ID, and Deezer's search by name too often picks the wrong artist
      artistsWithoutArt.set(key, '');
    } else if (!(await isAlreadyDownloaded(mbid))) {
      try {
        const url = await fetchArtForArtist(key, mbid);
        fetched++;
        mBIDToUrlMap.set(mbid, url);
      } catch (ee) {
        artistsWithoutArt.set(key, mbid);
      }
    }
    count++;
    if (count % percent === 0) {
      if (!daemonMode) {
        spinner.color = 'yellow';
        spinner.text = `\tChecking cache and resolving URLs: ${styleText(
          'yellow',
          (count / percent).toString(),
        )}%`;
      }
      if (daemonMode) writeStatus({ artists: { art: map.size, done: count } });
    }
  });
  const stop = new Date().getTime();
  if (!daemonMode) spinner.stop();
  if (!isTurbo) {
    if (!daemonMode)
      console.log(
        `\tChecking cache and resolving URLs:
      \t\tCached: ${styleText('green', (count - fetched).toString())}
      \t\tNew: ${styleText('green', fetched.toString())}
      \t\tTime taken: ${styleText('yellow', timeSpan(stop - start))}`,
      );
  } else {
    if (!daemonMode)
      console.log(
        `\tResolving URLs:
      \t\tNew: ${styleText('green', fetched.toString())}
      \t\tTime taken: ${styleText('yellow', timeSpan(stop - start))}`,
      );
  }
  if (daemonMode)
    writeStatus({
      artists: {
        cached: count - fetched,
        new: fetched,
        time: timeSpan(stop - start),
      },
    });
  return { mBIDToUrlMap, artistsWithoutArt };
};
/*
  map: `credit|||title` → JSON.stringify({ mbid, url }) or null
  albumKeys: `credit|||title` → album key, for albums without mbid

  Art for an album with an mbid is named after the mbid. Art for an album
  without one is searched by name and named after the album key; the URL
  found is returned in foundByName, to keep in albums.json.
*/
export const getArtForAlbums = async (
  map,
  isTurbo = false,
  daemonMode = false,
  albumKeys = new Map(),
) => {
  const mBIDToUrlMapForAlbums = new Map();
  const foundByName = new Map();
  const albumsWithoutArt = new Map();
  const start = new Date().getTime();
  const percent = Math.ceil(map.size / 100);
  let count = 0;
  let fetch = 0;
  const spinner = daemonMode
    ? null
    : ora(
        `\tChecking cache and resolving URLs: ${styleText('green', map.size.toString())}`,
      ).start();

  await asyncForEach(Array.from(map.keys()), async key => {
    const json = map.get(key);
    let hasMBID = false;
    let mbid = null;
    let cachedUrl = '';
    try {
      const parsed = JSON.parse(json);
      mbid = parsed?.mbid;
      cachedUrl = parsed?.url || '';
      hasMBID = !!mbid;
    } catch (e) {
      console.warn(
        `\n\t\tEncountered an error while parsing meta-info for ${styleText(
          'yellow',
          key,
        )} with ${styleText('yellow', json)}`,
      );
    }
    const artist = key.split('|||').shift();
    const album = key.split('|||').pop();
    if (hasMBID) {
      if (!(await isAlreadyDownloaded(mbid))) {
        try {
          const url = await fetchArtForAlbum({ artist, album, id: mbid });
          mBIDToUrlMapForAlbums.set(mbid, url);
          fetch++;
        } catch (ee) {
          albumsWithoutArt.set(key, mbid);
        }
      }
    } else {
      const albumKey = albumKeys.get(key);
      if (albumKey && !(await isAlreadyDownloaded(albumKey))) {
        if (cachedUrl) {
          // found by an earlier run: download again without searching
          mBIDToUrlMapForAlbums.set(albumKey, await largest(cachedUrl));
          fetch++;
        } else {
          try {
            // without an ID only Deezer, Last.fm and iTunes can search by name
            const url = await fetchArtForAlbum({ artist, album });
            mBIDToUrlMapForAlbums.set(albumKey, url);
            foundByName.set(key, url);
            fetch++;
          } catch (ee) {
            albumsWithoutArt.set(key, '');
          }
        }
      }
    }
    count++;
    if (count % percent === 0) {
      if (!daemonMode) {
        spinner.color = 'yellow';
        spinner.text = `\tChecking cache and resolving URLs: ${styleText(
          'yellow',
          (count / percent).toString(),
        )}%`;
      }
      if (daemonMode) writeStatus({ albums: { art: map.size, done: count } });
    }
  });
  const stop = new Date().getTime();
  if (!daemonMode) spinner.stop();
  if (!isTurbo) {
    if (!daemonMode)
      console.log(
        `\tChecking cache and resolving URLs:
      \t\tCached: ${styleText('green', (count - fetch).toString())}
      \t\tNew: ${styleText('green', fetch.toString())}
      \t\tTime taken: ${styleText('yellow', timeSpan(stop - start))}`,
      );
  } else {
    if (!daemonMode)
      console.log(
        `\tResolving URLs:
      \t\tNew: ${styleText('green', fetch.toString())}
      \t\tTime taken: ${styleText('yellow', timeSpan(stop - start))}`,
      );
  }
  if (daemonMode)
    writeStatus({
      albums: {
        cached: count - fetch,
        new: fetch,
        time: timeSpan(stop - start),
      },
    });
  return { mBIDToUrlMapForAlbums, albumsWithoutArt, foundByName };
};

export const downloadImageForMBIDs = async (map, daemonMode = false) => {
  await asyncForEach(Array.from(map.keys()), async key => {
    const url = map.get(key);
    if (url) {
      if (!daemonMode)
        console.log(`\t\tDownloading: ${styleText('green', url)} ...`);
      let downloaded = false;
      for (let attempt = 0; attempt < 4 && !downloaded; attempt++) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30_000);
        try {
          const res = await fetch(url, { signal: controller.signal });
          if (!res.ok) {
            const error = new Error(`Image server returned HTTP ${res.status}`);
            error.status = res.status;
            error.retryAfter = res.headers.get('retry-after');
            await res.body?.cancel();
            throw error;
          }
          await writeBlob(key, res, url);
          downloaded = true;
        } catch (error) {
          const retryable =
            [408, 429, 500, 502, 503, 504].includes(error.status) ||
            [
              'ECONNRESET',
              'ETIMEDOUT',
              'ECONNREFUSED',
              'EPIPE',
              'EAI_AGAIN',
              'UND_ERR_SOCKET',
              'UND_ERR_CONNECT_TIMEOUT',
              'UND_ERR_HEADERS_TIMEOUT',
              'UND_ERR_BODY_TIMEOUT',
            ].includes(error.code ?? error.cause?.code) ||
            error.name === 'AbortError';
          if (!retryable || attempt === 3) {
            console.warn(
              `\n\t\tFailed to download artwork ${styleText('yellow', key)}: ${styleText('yellow', error.message)}`,
            );
            break;
          }

          await sleep(getDownloadRetryDelay(error.retryAfter, attempt));
        } finally {
          clearTimeout(timeout);
        }
      }
    }
  });
};
