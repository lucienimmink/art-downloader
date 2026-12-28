import { fetchWithTimeout } from '../../fetchWithTimeout.js';
import { getMetaInfo } from '../metainfo.js';

const SIZE = /\/i\/u\/[^/]+\//;

export const isSmallLastfmUrl = url => url.includes('/i/u/300x300/');

/*
  Last.fm names its images at 300 pixels at most. Of most there is the
  original too, at the same address without the size, but not of all.
*/
export const largest = async url => {
  if (!isSmallLastfmUrl(url)) return url;
  const original = url.replace(SIZE, '/i/u/');
  try {
    const { ok } = await fetchWithTimeout(original, {
      method: 'HEAD',
      timeout: 5000,
    });
    return ok ? original : url;
  } catch {
    return url;
  }
};

const fetchArt = async ({ artist, album }) => {
  const json = await getMetaInfo({ artist, album });
  const {
    album: { image },
  } = json;
  const url = image[image.length - 1]['#text'];
  return url && (await largest(url));
};

export { fetchArt };
