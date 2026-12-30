import * as fs from 'node:fs/promises';
import { styleText } from 'node:util';
import { asyncForEach, usedArtNames } from './helpers.js';
import {
  allArtFiles,
  artName,
  artPath,
  moveToRemoved,
  removed_folder,
  writeStatus,
} from './write.js';
import { THUMBNAIL_PIXELS } from './thumbnails.js';

// An MBID or a key of the music file. Any other name is not of this program.
const ART_NAME = /^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{16})$/i;

const removeThumbnails = async used => {
  const folder = artPath(THUMBNAIL_PIXELS);
  let files = [];
  try {
    files = await fs.readdir(folder);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const unused = files.filter(file => {
    const name = artName(file);
    return (
      file.endsWith('.webp') &&
      ART_NAME.test(name) &&
      !used.has(name.toLowerCase())
    );
  });
  await asyncForEach(unused, file =>
    fs.rm(`${folder}/${file}`, { force: true }),
  );
  return unused.length;
};

/*
  Moves the art of artists and albums that are no longer in the music file to
  a folder of its own. Their thumbnails are deleted: those can be made again.
  Returns how many files were moved and failed, and how many thumbnails went.
*/
export const removeUnusedArt = async (music, daemonMode = false) => {
  const result = { moved: 0, failed: 0, thumbnails: 0 };
  // more likely a scan that went wrong than a collection without music
  if (
    !Object.keys(music.albums ?? {}).length ||
    !Object.keys(music.artists ?? {}).length
  ) {
    console.warn(
      `\t${styleText('red', 'No albums or artists in the music file')}, so no art is removed`,
    );
    return result;
  }
  const files = (await allArtFiles()).filter(file =>
    ART_NAME.test(artName(file)),
  );
  const used = await usedArtNames(
    music,
    new Set(files.map(file => artName(file).toLowerCase())),
  );
  const unused = files.filter(file => !used.has(artName(file).toLowerCase()));
  let done = 0;
  await asyncForEach(unused, async file => {
    try {
      await moveToRemoved(file);
      result.moved++;
    } catch (error) {
      result.failed++;
      // it is still there, and so is its thumbnail
      used.add(artName(file).toLowerCase());
      console.warn(
        `\n\t\tFailed to remove artwork ${styleText('yellow', file)}: ${styleText('yellow', error.message)}`,
      );
    }
    done++;
    if (daemonMode && done % 10 === 0)
      writeStatus({ unused: { art: unused.length, done } });
  });
  result.thumbnails = await removeThumbnails(used);
  if (daemonMode) {
    writeStatus({ unused: result });
    return result;
  }
  console.log(`\tChecked: ${styleText('green', files.length.toString())}`);
  console.log(`\tRemoved: ${styleText('green', result.moved.toString())}`);
  if (result.failed)
    console.log(`\tFailed: ${styleText('red', result.failed.toString())}`);
  if (result.moved)
    console.log(`\tThe files that were removed are in ${removed_folder}`);
  return result;
};
