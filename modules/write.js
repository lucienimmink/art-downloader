import * as fs from 'node:fs/promises';
import * as fsSync from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { styleText } from 'node:util';
import { fitArt, warnIfLarge } from './fitArt.js';

const { ART_FOLDER, OUTPUT_FOLDER, REPLACED_FOLDER } = process.env;

const output_folder = OUTPUT_FOLDER || './output';
const art_folder = ART_FOLDER || `${output_folder}/art`;
export const replaced_folder = REPLACED_FOLDER || `${output_folder}/replaced`;

export const writeMap = async (map, name = 'artists') => {
  const obj = Object.fromEntries(map);
  const json = JSON.stringify(obj);
  await fs.writeFile(`${output_folder}/${name}.json`, json);
};

let downloadedFiles;

export const writeBlob = async (key, res, url) => {
  const fileType = url.split('.').pop();
  const bytes = await fitArt(Buffer.from(await res.arrayBuffer()));
  await fs.mkdir(art_folder, { recursive: true });
  const filePath = `${art_folder}/${key}.${fileType}`;
  try {
    await fs.writeFile(filePath, bytes);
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
  warnIfLarge(key, bytes);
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

export const allArtFiles = async () => [...(await loadDownloadedFiles())];

// the file name without its extension: an MBID or an album key
export const artName = file => {
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.substring(0, dot) : file;
};

const artFilesOf = async id =>
  [...(await loadDownloadedFiles())].filter(file => artName(file) === id);

export const isAlreadyDownloaded = async id =>
  (await artFilesOf(id)).length > 0;

export const findArtFile = async id => {
  const files = await artFilesOf(id);
  // more than one: somebody put another next to it, so leave them alone
  return files.length === 1 ? `${art_folder}/${files[0]}` : null;
};

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Keeps art that is about to be replaced, next to what an earlier run kept
export const keepReplaced = async (file, bytes) => {
  await fs.mkdir(replaced_folder, { recursive: true });
  const dot = file.lastIndexOf('.');
  for (let count = 1; ; count++) {
    const name =
      count === 1 ? file : `${file.slice(0, dot)}.${count}${file.slice(dot)}`;
    const path = `${replaced_folder}/${name}`;
    try {
      await fs.writeFile(path, bytes, { flag: 'wx' });
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (hash(await fs.readFile(path)) === hash(bytes)) return;
    }
  }
};

// what was replaced in this run: id → { fileType, hash } of the old file
const replacedArt = new Map();

// Puts other art in place of what there is, which stays until the new is there
export const replaceArt = async (id, fileType, bytes) => {
  const oldPath = await findArtFile(id);
  if (!oldPath) throw new Error('No art to replace');
  const old = {
    fileType: oldPath.split('.').pop(),
    hash: hash(await fs.readFile(oldPath)),
  };
  const newPath = `${art_folder}/${id}.${fileType}`;
  const temporaryPath = `${art_folder}/.new-${randomUUID()}`;
  try {
    await fs.writeFile(temporaryPath, bytes);
    await fs.rename(temporaryPath, newPath);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true });
    throw error;
  }
  if (newPath !== oldPath) await fs.rm(oldPath, { force: true });
  downloadedFiles.delete(`${id}.${old.fileType}`);
  downloadedFiles.add(`${id}.${fileType}`);
  // replaced twice: a copy in the album folder is of the first
  if (!replacedArt.has(id)) replacedArt.set(id, old);
  warnIfLarge(id, bytes);
};

/*
  The cover in the album folder, when it is a copy of the art that was
  replaced, goes along. Any other cover is the user's own. Returns whether
  the folder keeps the cover it has.
*/
const updateReplacedCover = (path, id, fileType, onUpdated) => {
  const old = replacedArt.get(id);
  if (!old) return false;
  const oldCover = `${path}/cover.${old.fileType}`;
  if (!fsSync.existsSync(oldCover)) return false;
  if (hash(fsSync.readFileSync(oldCover)) !== old.hash) return true;
  if (
    old.fileType !== fileType &&
    fsSync.existsSync(`${path}/cover.${fileType}`)
  )
    return true;
  // via a buffer, as below
  const data = fsSync.readFileSync(`${art_folder}/${id}.${fileType}`);
  fsSync.writeFileSync(`${path}/cover.${fileType}`, data);
  if (old.fileType !== fileType) fsSync.rmSync(oldCover);
  onUpdated();
  return true;
};

let locked = false;
export const writeStatus = async (newStatus, forced = false) => {
  if (locked && !forced) return;
  locked = true;
  const json = JSON.stringify(newStatus);
  await fs.writeFile(`${output_folder}/status.json`, json);
  locked = false;
};

export const updateWriteSource = (paths, daemonMode = false) => {
  let newFiles = 0;
  if (!daemonMode)
    console.log(
      `\tChecking ${styleText('green', paths.size.toString())} source folders`,
    );
  if (daemonMode) writeStatus({ folders: { total: paths.size } });
  const artFolder = fsSync.readdirSync(art_folder);
  // keyed by album mbid, or by album key for albums without one
  paths.forEach((path, id) => {
    if (fsSync.existsSync(path)) {
      const artFile = artFolder.filter(file => artName(file) === id);
      if (artFile.length === 1) {
        const fileType = artFile[0].split('.').pop();
        let hasCover = true;
        try {
          hasCover =
            updateReplacedCover(path, id, fileType, () => newFiles++) ||
            fsSync.existsSync(`${path}/cover.${fileType}`);
        } catch (err) {
          console.error(
            `${styleText('red', 'Error')} replacing the cover in ${path}: ${err.toString()}`,
          );
        }
        if (!hasCover) {
          try {
            // copy via a buffer to avoid issues with cross-device copying (e.g. when the source is on a mounted drive)
            const data = fsSync.readFileSync(`${art_folder}/${artFile[0]}`);
            fsSync.writeFileSync(`${path}/cover.${fileType}`, data);
            newFiles++;
          } catch (err) {
            console.error(
              `${styleText('red', 'Error')} copying file ${artFile[0]} to ${path}/cover.${fileType}: ${err.toString()}`,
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
