import { styleText } from 'node:util';
import sharp from 'sharp';

// Art is at most this many pixels wide and high
export const MAX_PIXELS = 1200;
const MB = 1024 * 1024;
// Art of more than this is mentioned, and of more than the second not used
export const LARGE_BYTES = MB;
const MAX_BYTES = 5 * MB;

const inMB = bytes => `${(bytes.length / MB).toFixed(1)} MB`;

const metadataOf = async bytes => {
  try {
    return await sharp(bytes).metadata();
  } catch {
    // not an image we know: there is nothing to make smaller
    return {};
  }
};

/*
  The art as it is used: made smaller when it is over 1200 pixels, of the same
  file type and with the same proportions. Throws when it is over 5 MB then.
*/
export const fitArt = async original => {
  let bytes = original;
  const { width, height, format } = await metadataOf(original);
  if (Math.max(width, height) > MAX_PIXELS) {
    const smaller = sharp(original)
      .autoOrient()
      .resize(MAX_PIXELS, MAX_PIXELS, { fit: 'inside' });
    bytes = await (
      format === 'jpeg' ? smaller.jpeg({ quality: 90 }) : smaller
    ).toBuffer();
  }
  if (bytes.length > MAX_BYTES)
    throw new Error(`The file is ${inMB(bytes)}, more than 5 MB`);
  return bytes;
};

export const warnIfLarge = (id, bytes) => {
  if (bytes.length <= LARGE_BYTES) return;
  console.warn(
    `\n\t\tLarge artwork ${styleText('yellow', id)}: ${styleText('yellow', inMB(bytes))}`,
  );
};
