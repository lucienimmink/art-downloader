import * as fs from 'node:fs/promises';
import * as fsSync from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { styleText } from 'node:util';
import { fitArt, warnIfLarge } from './fitArt.js';

const { ART_FOLDER, OUTPUT_FOLDER, REPLACED_FOLDER, REMOVED_FOLDER } =
  process.env;

const output_folder = OUTPUT_FOLDER || './output';
const art_folder = ART_FOLDER || `${output_folder}/art`;
export const replaced_folder = REPLACED_FOLDER || `${output_folder}/replaced`;
export const removed_folder = REMOVED_FOLDER || `${output_folder}/removed`;

export const writeMap = async (map, name = 'artists') => {
  const obj = Object.fromEntries(map);
  const json = JSON.stringify(obj);
  await fs.mkdir(output_folder, { recursive: true });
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

// Keeps art that is about to go, next to what an earlier run kept
const keep = async (folder, file, bytes) => {
  await fs.mkdir(folder, { recursive: true });
  const dot = file.lastIndexOf('.');
  for (let count = 1; ; count++) {
    const name =
      count === 1 ? file : `${file.slice(0, dot)}.${count}${file.slice(dot)}`;
    const path = `${folder}/${name}`;
    try {
      await fs.writeFile(path, bytes, { flag: 'wx' });
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (hash(await fs.readFile(path)) === hash(bytes)) return;
    }
  }
};

export const keepReplaced = (file, bytes) => keep(replaced_folder, file, bytes);

// what was replaced in this run: id → [{ fileType, hash }] of the old files
const replacedArt = new Map();
const noteReplaced = (id, fileType, bytes) =>
  replacedArt.set(id, [
    ...(replacedArt.get(id) ?? []),
    { fileType, hash: hash(bytes) },
  ]);

export const artPath = file => `${art_folder}/${file}`;

const writeArt = async (file, bytes) => {
  const temporaryPath = artPath(`.new-${randomUUID()}`);
  try {
    await fs.writeFile(temporaryPath, bytes);
    await fs.rename(temporaryPath, artPath(file));
  } catch (error) {
    await fs.rm(temporaryPath, { force: true });
    throw error;
  }
  downloadedFiles.add(file);
};

const removeArt = async file => {
  await fs.rm(artPath(file), { force: true });
  downloadedFiles.delete(file);
};

// A copy, as the folders can be on different drives
export const moveToRemoved = async file => {
  await keep(removed_folder, file, await fs.readFile(artPath(file)));
  await removeArt(file);
};

// Puts other art in place of what there is, which stays until the new is there
export const replaceArt = async (id, fileType, bytes) => {
  const oldPath = await findArtFile(id);
  if (!oldPath) throw new Error('No art to replace');
  const old = oldPath.split('/').pop();
  const oldBytes = await fs.readFile(oldPath);
  const file = `${id}.${fileType}`;
  await writeArt(file, bytes);
  if (file !== old) await removeArt(old);
  noteReplaced(id, old.split('.').pop(), oldBytes);
  warnIfLarge(id, bytes);
};

/*
  Leaves one file of art that has more: `file`, with other bytes when given.
  `others` are the files that go, by name, with their bytes.
*/
export const mergeArt = async (id, file, bytes, others) => {
  if (bytes) await writeArt(file, bytes);
  for (const [other, oldBytes] of others) {
    if (other !== file) await removeArt(other);
    noteReplaced(id, other.split('.').pop(), oldBytes);
  }
  if (bytes) warnIfLarge(id, bytes);
};

/*
  The cover in the album folder, when it is a copy of the art that was
  replaced, goes along. Any other cover is the user's own. Returns whether
  the folder keeps the cover it has.
*/
const updateReplacedCover = (path, id, fileType, onUpdated) => {
  const covers = (replacedArt.get(id) ?? []).filter(old =>
    fsSync.existsSync(`${path}/cover.${old.fileType}`),
  );
  if (!covers.length) return false;
  const copies = covers.filter(
    old =>
      hash(fsSync.readFileSync(`${path}/cover.${old.fileType}`)) === old.hash,
  );
  if (!copies.length) return true;
  if (
    !copies.some(old => old.fileType === fileType) &&
    fsSync.existsSync(`${path}/cover.${fileType}`)
  )
    return true;
  // via a buffer, as below
  const data = fsSync.readFileSync(`${art_folder}/${id}.${fileType}`);
  fsSync.writeFileSync(`${path}/cover.${fileType}`, data);
  for (const old of copies)
    if (old.fileType !== fileType)
      fsSync.rmSync(`${path}/cover.${old.fileType}`, { force: true });
  onUpdated();
  return true;
};

let locked = false;
export const writeStatus = async (newStatus, forced = false) => {
  if (locked && !forced) return;
  locked = true;
  try {
    const json = JSON.stringify(newStatus);
    await fs.mkdir(output_folder, { recursive: true });
    await fs.writeFile(`${output_folder}/status.json`, json);
  } finally {
    locked = false;
  }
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
