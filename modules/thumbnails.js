import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { styleText } from 'node:util';
import sharp from 'sharp';
import { asyncForEach } from './helpers.js';
import { artPath, findArtFile, writeStatus } from './write.js';

// Thumbnails are at most this many pixels wide and high, in a folder by that name
export const THUMBNAIL_PIXELS = 400;

const folder = artPath(THUMBNAIL_PIXELS);

const changedAt = async path => {
  try {
    return (await fs.stat(path)).mtimeMs;
  } catch (error) {
    if (error.code === 'ENOENT') return -1;
    throw error;
  }
};

/*
  Art as a square WebP, never larger than the art itself. Of a photo of an
  artist it keeps the part that stands out most, such as a face; of a cover
  the middle.
*/
export const toThumbnail = async (original, isArtist = false) => {
  const { autoOrient } = await sharp(original).metadata();
  const size = Math.min(THUMBNAIL_PIXELS, autoOrient.width, autoOrient.height);
  return sharp(original)
    .autoOrient()
    .resize(size, size, {
      fit: 'cover',
      position: isArtist ? sharp.strategy.attention : 'centre',
    })
    .webp({ quality: 78 })
    .toBuffer();
};

const makeThumbnail = async (id, isArtist) => {
  const original = await findArtFile(id);
  if (!original) return 'none';
  const path = `${folder}/${id}.webp`;
  // art that was replaced is newer than its thumbnail
  if ((await changedAt(path)) >= (await changedAt(original))) return 'there';
  const bytes = await toThumbnail(await fs.readFile(original), isArtist);
  const temporaryPath = `${folder}/.new-${randomUUID()}`;
  try {
    await fs.writeFile(temporaryPath, bytes);
    await fs.rename(temporaryPath, path);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true });
    throw error;
  }
  return 'made';
};

/*
  Makes the thumbnails that are missing, or older than their art.
  ids: MBID or key → whether it is an artist
  Returns how many were made, were there already, failed, and have no art.
*/
export const makeThumbnails = async (ids, daemonMode = false) => {
  await fs.mkdir(folder, { recursive: true });
  const result = { made: 0, there: 0, none: 0, failed: 0 };
  let done = 0;
  await asyncForEach([...ids], async ([id, isArtist]) => {
    try {
      result[await makeThumbnail(id, isArtist)]++;
    } catch (error) {
      result.failed++;
      console.warn(
        `\n\t\tFailed to make a thumbnail of ${styleText('yellow', id)}: ${styleText('yellow', error.message)}`,
      );
    }
    done++;
    if (daemonMode && done % 10 === 0)
      writeStatus({ thumbnails: { art: ids.size, done } });
  });
  if (daemonMode) {
    writeStatus({ thumbnails: result });
    return result;
  }
  console.log(`\tMade: ${styleText('green', result.made.toString())}`);
  console.log(
    `\tThere already: ${styleText('green', result.there.toString())}`,
  );
  if (result.failed)
    console.log(`\tFailed: ${styleText('red', result.failed.toString())}`);
  return result;
};
