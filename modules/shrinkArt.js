import * as fs from 'node:fs/promises';
import { styleText } from 'node:util';
import sharp from 'sharp';
import { fitArt, MAX_PIXELS } from './fitArt.js';
import { asyncForEach } from './helpers.js';
import {
  allArtFiles,
  artName,
  artPath,
  keepReplaced,
  mergeArt,
  replaceArt,
  replaced_folder,
  writeStatus,
} from './write.js';

// Replaced by WebP, which every browser shows and is smaller without loss
const TO_WEBP = ['gif', 'png'];
const IMAGES = /\.(jpe?g|png|gif|webp|avif)$/i;

const inMB = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// Without loss, except for a JPEG: that has loss already, and would only grow
const toWebp = async (original, format) =>
  fitArt(
    await sharp(original)
      .autoOrient()
      .resize(MAX_PIXELS, MAX_PIXELS, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp(format === 'jpeg' ? { quality: 90 } : { lossless: true })
      .toBuffer(),
  );

/*
  The art as it should be: { fileType, bytes }, or null when it is that already.
  Of an animation only the first frame is left.
*/
const shrink = async (original, fileType) => {
  const { width, height, format, pages = 1 } = await sharp(original).metadata();
  if (TO_WEBP.includes(format) || pages > 1) {
    return { fileType: 'webp', bytes: await toWebp(original, format) };
  }
  if (Math.max(width, height) <= MAX_PIXELS) return null;
  return { fileType, bytes: await fitArt(original) };
};

const inspect = async file => {
  const bytes = await fs.readFile(artPath(file));
  try {
    const { width, height, format, pages = 1 } = await sharp(bytes).metadata();
    return { file, bytes, format, pages, size: Math.max(width, height) };
  } catch {
    return { file, bytes, size: 0 };
  }
};

// WebP is there already, and a JPEG has lost something
const RANK = { webp: 2, jpeg: 0 };
const rank = ({ format }) => RANK[format] ?? 1;

/*
  Art with more than one file, such as a JPEG and a PNG, becomes one WebP: of
  the largest, as far as that is used.
*/
const merge = async (id, files) => {
  const images = await Promise.all(files.map(inspect));
  const used = ({ size }) => Math.min(size, MAX_PIXELS);
  const [best] = images.toSorted(
    (a, b) => used(b) - used(a) || rank(b) - rank(a),
  );
  if (!best.size) throw new Error('None of its files is an image');
  const file = `${id}.webp`;
  const isFine =
    best.file === file &&
    best.format === 'webp' &&
    best.pages === 1 &&
    best.size <= MAX_PIXELS;
  const bytes = isFine ? null : await toWebp(best.bytes, best.format);
  const others = images
    .filter(image => !isFine || image !== best)
    .map(image => [image.file, image.bytes]);
  for (const other of others) await keepReplaced(...other);
  await mergeArt(id, file, bytes, others);
  const total = list => list.reduce((sum, [, { length }]) => sum + length, 0);
  return {
    replaced: others.length,
    before: total(others),
    after: bytes?.length ?? 0,
  };
};

const shrinkOne = async (id, file) => {
  const original = await fs.readFile(artPath(file));
  const smaller = await shrink(original, file.split('.').pop());
  if (!smaller) return { replaced: 0, before: 0, after: 0 };
  await keepReplaced(file, original);
  await replaceArt(id, smaller.fileType, smaller.bytes);
  return {
    replaced: 1,
    before: original.length,
    after: smaller.bytes.length,
  };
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
  const art = [...Map.groupBy(files, artName)];
  await asyncForEach(art, async ([id, names]) => {
    try {
      const { replaced, before, after } =
        names.length > 1
          ? await merge(id, names)
          : await shrinkOne(id, names[0]);
      result.replaced += replaced;
      result.before += before;
      result.after += after;
    } catch (error) {
      result.failed++;
      console.warn(
        `\n\t\tFailed to shrink artwork ${styleText('yellow', names.join(', '))}: ${styleText('yellow', error.message)}`,
      );
    }
    done++;
    if (daemonMode && done % 10 === 0)
      writeStatus({ shrink: { art: art.length, done } });
  });
  if (daemonMode) {
    writeStatus({ shrink: result });
    return result;
  }
  console.log(`\tChecked: ${styleText('green', art.length.toString())}`);
  console.log(
    `\tReplaced: ${styleText('green', result.replaced.toString())}, ${inMB(result.before)} is now ${inMB(result.after)}`,
  );
  if (result.failed)
    console.log(`\tFailed: ${styleText('red', result.failed.toString())}`);
  if (result.replaced)
    console.log(`\tThe files they replace are in ${replaced_folder}`);
  return result;
};
