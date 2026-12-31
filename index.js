import { styleText } from 'node:util';
import { readPackage } from 'read-pkg';
import {
  readMusicFile,
  parseMusicFile,
  readOutputfile,
} from './modules/read.js';
import { printTable } from './modules/print.js';
import { printMbid } from './modules/mbid.js';
import timeSpan from './modules/hms.js';
import { artIds, handle } from './modules/helpers.js';
import { removeUnusedArt } from './modules/removeUnused.js';
import { shrinkAllArt } from './modules/shrinkArt.js';
import { makeThumbnails } from './modules/thumbnails.js';
import { writeStatus } from './modules/write.js';

/*
  From NPM 12 onwards npm_config variables cannot be read anymore.
  Feel free to give me a hint on how to fix this.
*/

const {
  SKIPARTISTS,
  SKIPALBUMS,
  PRINT_ARTISTS_WITHOUT_ART,
  PRINT_ARTISTS,
  PRINT_ALBUMS_WITHOUT_ART,
  PRINT_ALBUMS,
  WRITE_SOURCE,
  TURBO_MODE,
  DAEMON_MODE,
  REMOVE_UNUSED,
  SHRINK_ART,
  SHRINK_ONLY,
  THUMBNAILS,
} = process.env;

// `pnpm mbid <artist> [album]` only looks up an MBID
if (process.argv[2] === 'mbid') {
  process.exit(await printMbid(process.argv.slice(3)));
}

const loadMusic = async () => {
  try {
    return parseMusicFile(await readMusicFile());
  } catch (error) {
    console.error(styleText('red', error.message));
    if (DAEMON_MODE)
      await writeStatus({ status: 'error', error: error.message }, true);
    process.exit(1);
  }
};

readPackage().then(async ({ name, version }) => {
  if (!DAEMON_MODE)
    console.log(`Starting ${styleText('green', `${name} v${version}`)}\n`);
  if (DAEMON_MODE) writeStatus({ status: 'running' });
  let printtype = '';
  let printFilter = '';

  if (PRINT_ARTISTS_WITHOUT_ART) {
    printtype = 'artists-without-art';
  }
  if (PRINT_ARTISTS) {
    printtype = 'artists';
  }
  if (PRINT_ALBUMS) {
    printtype = 'albums';
  }
  if (PRINT_ALBUMS_WITHOUT_ART) {
    printtype = 'albums';
    printFilter = 'unknown';
  }
  if (printtype) {
    const list = JSON.parse(await readOutputfile(printtype, printFilter));
    printTable(list, printtype, printFilter);
    process.exit(0);
  }
  if (WRITE_SOURCE) {
    const data = await loadMusic();
    await handle(data, 'writeSource', TURBO_MODE, DAEMON_MODE);
    process.exit(0);
  }

  const start = new Date().getTime();
  const data = await loadMusic();
  if (!SKIPARTISTS && !SHRINK_ONLY) {
    await handle(data, 'artists', TURBO_MODE, DAEMON_MODE);
  }
  if (!SKIPALBUMS && !SHRINK_ONLY) {
    await handle(data, 'albums', TURBO_MODE, DAEMON_MODE);
  }
  if (REMOVE_UNUSED) {
    if (!DAEMON_MODE)
      console.log(`Removing ${styleText('cyan', 'Unused art')}`);
    if (DAEMON_MODE) writeStatus({ action: 'unused' });
    await removeUnusedArt(data, !!DAEMON_MODE);
  }
  if (SHRINK_ART || SHRINK_ONLY) {
    if (!DAEMON_MODE) console.log(`Shrinking ${styleText('cyan', 'Art')}`);
    if (DAEMON_MODE) writeStatus({ action: 'shrink' });
    // before the album folders get their copies
    await shrinkAllArt(!!DAEMON_MODE);
  }
  if (THUMBNAILS) {
    if (!DAEMON_MODE) console.log(`Making ${styleText('cyan', 'Thumbnails')}`);
    if (DAEMON_MODE) writeStatus({ action: 'thumbnails' });
    // of the art as it is after all of the above
    await makeThumbnails(await artIds(data), !!DAEMON_MODE);
  }
  await handle(data, 'writeSource', TURBO_MODE, DAEMON_MODE);
  const stop = new Date().getTime();
  if (!DAEMON_MODE)
    console.log(`Finished in ${styleText('yellow', timeSpan(stop - start))}`);
  if (DAEMON_MODE) writeStatus({ status: 'done' }, true);
});
