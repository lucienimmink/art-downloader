import * as fs from 'node:fs/promises';
import { styleText } from 'node:util';
import sharp from 'sharp';
import { fitArt, MAX_PIXELS } from './fitArt.js';
import { asyncForEach } from './helpers.js';
import {
  allArtFiles,
  artName,
  findArtFile,
  keepReplaced,
  replaceArt,
  replaced_folder,
  writeStatus,
} from './write.js';

// Replaced by WebP, which every browser shows and is smaller without loss
const TO_WEBP = ['gif', 'png'];
const IMAGES = /\.(jpe?g|png|gif|webp|avif)$/i;

const inMB = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/*
  The art as it should be: { fileType, bytes }, or null when it is that already.
  Of an animation only the first frame is left.
*/
const shrink = async (original, fileType) => {
  const { width, height, format, pages = 1 } = await sharp(original).metadata();
  if (TO_WEBP.includes(format) || pages > 1) {
    const bytes = await sharp(original)
      .autoOrient()
      .resize(MAX_PIXELS, MAX_PIXELS, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ lossless: true })
      .toBuffer();
    return { fileType: 'webp', bytes: await fitArt(bytes) };
  }
  if (Math.max(width, height) <= MAX_PIXELS) return null;
  return { fileType, bytes: await fitArt(original) };
};

/*
  Makes all art there is fit in 1200 by 1200, and GIF and PNG into WebP. What
  is replaced is kept in a folder of its own, to compare. Returns how many
  files were replaced and failed, and their sizes in bytes before and after.
*/
export const shrinkAllArt = async (daemonMode = false) => {
  const files = (await allArtFiles()).filter(
    file => IMAGES.test(file) && !file.startsWith('.'),
  );
  const result = { replaced: 0, failed: 0, before: 0, after: 0 };
  let done = 0;
  await asyncForEach(files, async file => {
    const id = artName(file);
    try {
      const path = await findArtFile(id);
      if (!path) throw new Error('There is more than one file by this name');
      const original = await fs.readFile(path);
      const smaller = await shrink(original, file.split('.').pop());
      if (smaller) {
        await keepReplaced(file, original);
        await replaceArt(id, smaller.fileType, smaller.bytes);
        result.replaced++;
        result.before += original.length;
        result.after += smaller.bytes.length;
      }
    } catch (error) {
      result.failed++;
      console.warn(
        `\n\t\tFailed to shrink artwork ${styleText('yellow', file)}: ${styleText('yellow', error.message)}`,
      );
    }
    done++;
    if (daemonMode && done % 10 === 0)
      writeStatus({ shrink: { art: files.length, done } });
  });
  if (daemonMode) {
    writeStatus({ shrink: result });
    return result;
  }
  console.log(`\tChecked: ${styleText('green', files.length.toString())}`);
  console.log(
    `\tReplaced: ${styleText('green', result.replaced.toString())}, ${inMB(result.before)} is now ${inMB(result.after)}`,
  );
  if (result.failed)
    console.log(`\tFailed: ${styleText('red', result.failed.toString())}`);
  if (result.replaced)
    console.log(`\tThe files they replace are in ${replaced_folder}`);
  return result;
};
