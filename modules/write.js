import * as fs from 'node:fs/promises';
import * as fsSync from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { styleText } from 'node:util';

const { ART_FOLDER, OUTPUT_FOLDER } = process.env;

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

// the file name without its extension: an MBID or an album key
export const artName = file => {
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.substring(0, dot) : file;
};

export const isAlreadyDownloaded = async id => {
  const files = await loadDownloadedFiles();
  for (const file of files) {
    if (artName(file) === id) return true;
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
        if (!fsSync.existsSync(`${path}/cover.${fileType}`)) {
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
