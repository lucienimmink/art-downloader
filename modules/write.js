import * as fs from 'node:fs/promises';
import * as fsSync from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { styleText } from 'node:util';

const { ART_FOLDER, MUSIC_FILE, OUTPUT_FOLDER } = process.env;

const output_folder = OUTPUT_FOLDER || './output';
const art_folder = ART_FOLDER || `${output_folder}/art`;

export const writeMap = async (map, name = 'artists') => {
  const obj = Object.fromEntries(map);
  const json = JSON.stringify(obj);
  await fs.writeFile(`${output_folder}/${name}.json`, json);
};

let downloadedFiles;

export const writeBlob = async (key, res, url) => {
  const fileType = url.split('.').pop();
  await fs.mkdir(art_folder, { recursive: true });
  const filePath = `${art_folder}/${key}.${fileType}`;
  try {
    await pipeline(res.body, fsSync.createWriteStream(filePath));
  } catch (error) {
    try {
      await fs.unlink(filePath);
    } catch (cleanupError) {
      if (cleanupError.code !== 'ENOENT') {
        throw new AggregateError(
          [error, cleanupError],
          `Failed to remove incomplete artwork file ${filePath}`,
        );
      }
    }
    throw error;
  }
  downloadedFiles?.add(`${key}.${fileType}`);
};

const loadDownloadedFiles = async () => {
  if (downloadedFiles) return downloadedFiles;
  try {
    downloadedFiles = new Set(await fs.readdir(art_folder));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    downloadedFiles = new Set();
  }
  return downloadedFiles;
};

export const isAlreadyDownloaded = async mbid => {
  const files = await loadDownloadedFiles();
  for (const file of files) {
    if (file.includes(mbid)) return true;
  }
  return false;
};

let locked = false;
export const writeStatus = async (newStatus, forced = false) => {
  if (locked && !forced) return;
  locked = true;
  const json = JSON.stringify(newStatus);
  await fs.writeFile(`${output_folder}/status.json`, json);
  locked = false;
};

const isMissing = value =>
  value === null || value === undefined || value === '';

const lookupMBID = (map, name) => {
  if (isMissing(name)) return null;
  const mbid = map.get(name);
  return isMissing(mbid) ? null : mbid;
};

// fill a list of MBIDs that runs parallel to a list of names; existing values
// are kept, missing values are looked up and unknown values stay null so the
// indexes keep matching the names
const fillMBIDList = (names, mbids, map) => {
  const existing = Array.isArray(mbids) ? mbids : [];
  return names.map((name, i) =>
    isMissing(existing[i]) ? lookupMBID(map, name) : existing[i],
  );
};

export const updateData = async (obj, artists, albums) => {
  obj.forEach(entry => {
    if (isMissing(entry.artistmbid)) {
      entry.artistmbid = lookupMBID(artists, entry.artist);
    }
    if (Array.isArray(entry.artists) && entry.artists.length > 0) {
      entry.artistmbids = fillMBIDList(
        entry.artists,
        entry.artistmbids,
        artists,
      );
    }
    if (Array.isArray(entry.albumartists) && entry.albumartists.length > 0) {
      entry.albumartistmbids = fillMBIDList(
        entry.albumartists,
        entry.albumartistmbids,
        artists,
      );
    }
    const key = `${entry.albumartist || entry.artist}|||${entry.album}`;
    if (isMissing(entry.albummbid) && albums.has(key)) {
      try {
        const mbid = JSON.parse(albums.get(key))?.mbid;
        if (!isMissing(mbid)) entry.albummbid = mbid;
      } catch {
        // invalid cache entry, leave the album MBID empty
      }
    }
  });
  const json = JSON.stringify(obj);
  return await fs.writeFile(MUSIC_FILE || `src/node-music.json`, json);
};

export const updateWriteSource = (paths, daemonMode = false) => {
  let newFiles = 0;
  if (!daemonMode)
    console.log(
      `\tChecking ${styleText('green', paths.size.toString())} source folders`,
    );
  if (daemonMode) writeStatus({ folders: { total: paths.size } });
  const artFolder = fsSync.readdirSync(art_folder);
  paths.forEach((path, mbid) => {
    if (fsSync.existsSync(path)) {
      const artFile = artFolder.filter(file => file.includes(mbid));
      if (artFile.length === 1) {
        const fileType = artFile[0].split('.').pop();
        if (!fsSync.existsSync(`${path}/cover.${fileType}`)) {
          try {
            // copy via a buffer to avoid issues with cross-device copying (e.g. when the source is on a mounted drive)
            const data = fsSync.readFileSync(
              `${art_folder}/${mbid}.${fileType}`,
            );
            fsSync.writeFileSync(`${path}/cover.${fileType}`, data);
            newFiles++;
          } catch (err) {
            console.error(
              `${styleText('red', 'Error')} copying file ${mbid}.${fileType} to ${path}/cover.${fileType}: ${err.toString()}`,
            );
          }
        }
      }
    } else {
      console.warn(`⚠️  ${path} ${styleText('red', 'not found')}`);
    }
  });
  if (!daemonMode)
    console.log(
      `\tUpdated ${styleText('green', newFiles.toString())} source folder${newFiles === 1 ? '' : 's'}`,
    );
  if (daemonMode) writeStatus({ folders: { new: newFiles } });
};
