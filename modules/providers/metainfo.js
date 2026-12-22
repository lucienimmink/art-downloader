import { fetchWithTimeout } from '../fetchWithTimeout.js';

const { LASTFMAPIKEY } = process.env;

const getMetaInfo = async ({ artist, album }) => {
  if (!LASTFMAPIKEY)
    throw Error('no last.fm api key provided, cannot use provider');
  const searchParams = new URLSearchParams();
  searchParams.set('api_key', LASTFMAPIKEY);
  searchParams.set('artist', artist);
  searchParams.set('format', 'json');
  searchParams.set('autoCorrect', 'true');
  if (album) {
    searchParams.set('method', 'album.getinfo');
    searchParams.set('album', album);
  } else {
    searchParams.set('method', 'artist.getinfo');
  }
  const response = await fetchWithTimeout(
    `https://ws.audioscrobbler.com/2.0/?${searchParams}`,
  );
  if (!response.ok) {
    throw Error(`Last.fm returned HTTP ${response.status}`);
  }
  const json = await response.json();
  if (json.error) {
    throw Error(`Last.fm returned error ${json.error}: ${json.message || ''}`);
  }
  return json;
};

export { getMetaInfo };
