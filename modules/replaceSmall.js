import { styleText } from 'node:util';
import sharp from 'sharp';
import { asyncForEach } from './helpers.js';
import { albumArtUrls } from './fetchArt.js';
import { isSmallLastfmUrl } from './providers/album/lastfm.js';
import { findArtFile, replaceArt, writeStatus } from './write.js';

// Art of this many pixels or less is replaced when there is larger art
const SMALL = 300;
// No other provider is asked once there is art of this size
const LARGE = 1000;
// JSMusicDB can't show larger files
const MAX_BYTES = 10 * 1024 * 1024;

/*
  The art found can be of another album or edition: it has to look like what is
  there.
  The same cover scores above 0.75, also in other colours, and another cover
  below 0.4.
*/
const SAME = 0.7;
const FILE_TYPES = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };

const sizeOf = async image => {
  const { width, height, format } = await sharp(image).metadata();
  return { size: Math.max(width, height), type: FILE_TYPES[format] };
};

// the image as 16 by 16 pixels, as differences from its average
const thumbnail = async image => {
  const { data } = await sharp(image)
    .flatten({ background: '#fff' })
    .toColourspace('srgb')
    .resize(16, 16, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const mean = data.reduce((sum, value) => sum + value, 0) / data.length;
  return Array.from(data, value => value - mean);
};

const product = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

// how much two images look alike: 1 is the same, 0 has nothing in common
export const likeness = async (one, other) => {
  const [a, b] = await Promise.all([thumbnail(one), thumbnail(other)]);
  if (a.length !== b.length) return 0;
  return product(a, b) / Math.sqrt(product(a, a) * product(b, b)) || 0;
};

/*
  Which of these albums have small art.
  albums: MBID or album key → { artist, album, mbid }
  Returns the same, with the size of the art in pixels.
*/
export const findSmallArt = async albums => {
  const small = new Map();
  await asyncForEach([...albums], async ([id, album]) => {
    const file = await findArtFile(id);
    if (!file) return;
    try {
      const { size } = await sizeOf(file);
      if (size <= SMALL) small.set(id, { ...album, size, file });
    } catch {
      // not an image we know: leave it alone
    }
  });
  return small;
};

const download = async url => {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (
    !response.ok ||
    Number(response.headers.get('content-length')) > MAX_BYTES
  ) {
    await response.body?.cancel();
    return null;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  return bytes.length > MAX_BYTES ? null : bytes;
};

const replaceOne = async (id, { size, file, ...album }) => {
  let best = { size };
  for await (const url of albumArtUrls(album)) {
    // no larger than what is there
    if (isSmallLastfmUrl(url)) continue;
    try {
      const bytes = await download(url);
      if (!bytes) continue;
      const found = await sizeOf(bytes);
      if (!found.type || found.size <= best.size) continue;
      if ((await likeness(file, bytes)) < SAME) continue;
      best = { ...found, bytes, url };
    } catch {
      // this one is of no use: the next provider may have art
    }
    if (best.size >= LARGE) break;
  }
  if (!best.url) return null;
  await replaceArt(id, best.type, best.bytes);
  return best.url;
};

/*
  Replaces small art by the largest there is, or the first that is large
  enough. What is there stays when there is none. Returns id → URL of what was replaced.
*/
export const replaceSmallArt = async (small, daemonMode = false) => {
  const replaced = new Map();
  let done = 0;
  await asyncForEach([...small], async ([id, album]) => {
    try {
      const url = await replaceOne(id, album);
      if (url) {
        replaced.set(id, url);
        if (!daemonMode)
          console.log(`\t\tReplaced: ${styleText('green', url)}`);
      }
    } catch (error) {
      console.warn(
        `\n\t\tFailed to replace artwork ${styleText('yellow', id)}: ${styleText('yellow', error.message)}`,
      );
    }
    done++;
    if (daemonMode && done % 10 === 0)
      writeStatus({ albums: { art: small.size, done } });
  });
  return replaced;
};
