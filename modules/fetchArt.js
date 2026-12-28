import { config as albumConfig } from './providers/album/config.js';
import { config as artistConfig } from './providers/artist/config.js';
import { candidates, populate } from './providers/populate.js';

const fetchArtForArtist = async (artist, mbid) =>
  await populate({ artist, mbid }, artistConfig);

const fetchArtForAlbum = async ({ artist, album, id }) =>
  await populate({ artist, album, mbid: id }, albumConfig);

const albumArtUrls = album => candidates(album, albumConfig);

export { albumArtUrls, fetchArtForAlbum, fetchArtForArtist };
