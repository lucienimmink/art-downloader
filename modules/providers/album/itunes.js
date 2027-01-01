import { fetchWithTimeout } from '../../fetchWithTimeout.js';
import { plain } from '../../mbid.js';

// what a shop adds to the name of an album that has the same cover
const EDITION =
  /\s*[([][^)\]]*\b(edition|version|remaster(ed)?|deluxe|expanded|anniversary|bonus)\b[^)\]]*[)\]]/gi;

// iTunes ends the name of a short release with what it is
const title = name => plain(name.replace(/ - (single|ep)$/i, ''));
const baseTitle = name => title(name.replace(EDITION, ''));

/*
  The search also returns other albums when iTunes doesn't have this one, so
  the artist and the name must match.
*/
const fetchArt = async ({ artist, album }) => {
  const params = new URLSearchParams({
    term: `${artist} ${album}`,
    media: 'music',
    entity: 'album',
    limit: '25',
  });
  const response = await fetchWithTimeout(
    `https://itunes.apple.com/search?${params}`,
    { timeout: 10_000 },
  );
  if (response.status === 200) {
    const { results = [] } = await response.json();
    const ofArtist = results.filter(
      ({ artistName = '', artworkUrl100 }) =>
        artworkUrl100 && plain(artistName) === plain(artist),
    );
    const found =
      ofArtist.find(
        ({ collectionName = '' }) => title(collectionName) === title(album),
      ) ??
      ofArtist.find(
        ({ collectionName = '' }) =>
          baseTitle(collectionName) === baseTitle(album),
      );
    // the size is in the address
    if (found)
      return found.artworkUrl100.replace(/\/100x100bb\./, '/1200x1200bb.');
  }
  throw Error('no art found in provider itunes');
};

export { fetchArt };
