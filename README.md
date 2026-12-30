# Art-downloader

Download artist and album art based on their [MBID](https://musicbrainz.org/). This Node.js program reads the music file written by [scanner.py](https://github.com/lucienimmink/scanner.py) 3 or later (format 2, `node-music.v2.json`), as used by [JSMusicDB](https://www.jsmusicdb.com). MBIDs are the `mbid` of each artist and album in the music file; this program does not look them up and never writes to the music file. For each artist and album with an MBID, providers such as [fanart](https://fanart.tv/) and [Deezer](https://www.deezer.com/) are queried to find art. Albums without an MBID get art by name from Deezer and Last.fm. Artists without an MBID are skipped.

art-downloader 2 does not read format 1 (`node-music.json`, written by scanner.py 2 and earlier); it stops with a message when given one.

## Config

The following variables should be set in `.env`:

- `LASTFMAPIKEY`: your last.fm API key. Used as a fallback provider for album art, and needed to search art by name for albums without an MBID.
- `FANARTAPIKEY`: your fanart API key. Used for looking up missing art at fanart.
- `OUTPUT_FOLDER`: _optional_ the output folder for cache and status files.
- `ART_FOLDER`: _optional_ the output folder for the art images; defaults to `OUTPUT_FOLDER/art/`.
- `REPLACED_FOLDER`: _optional_ where `SHRINK_ART` keeps the files it replaces; defaults to `OUTPUT_FOLDER/replaced/`.
- `REMOVED_FOLDER`: _optional_ where `REMOVE_UNUSED` puts the art it removes; defaults to `OUTPUT_FOLDER/removed/`.
- `MUSIC_FILE`: _optional_ full path to your format 2 [music file](https://github.com/lucienimmink/scanner.py), written by scanner.py 3 or later; defaults to `src/node-music.v2.json`.
- `SOURCE_BASE`: _optional_ the music folder the scanner scanned; the `folder` of each album in `MUSIC_FILE` is relative to it. Used when writing `cover.*` to the album folders.
- `ART_DOWNLOADER_CONCURRENCY`: _optional_ maximum number of tasks processed concurrently. Must be a positive integer. The default is `8`. Lower values reduce provider and system load; higher values can speed up network-bound work but may trigger provider limits.

Example:

```dotenv
ART_DOWNLOADER_CONCURRENCY=4
```

## Options

Add any of these to your `.env` file any value will do

- `SKIPARTISTS` will skip all processing for artists.
- `SKIPALBUMS` will skip all processing for albums.
- `TURBO_MODE` only download art for artists and albums that are not in the cache yet. Small art is not replaced then.
- `SHRINK_ART` make all art there is fit in 1200 by 1200 pixels, and GIF and PNG into WebP. See [Shrinking all art](#shrinking-all-art).
- `SHRINK_ONLY` do only that: nothing is looked up or downloaded.
- `REMOVE_UNUSED` move art that no artist or album in the music file uses to `REMOVED_FOLDER`. See [Unused art](#unused-art).
- `THUMBNAILS` also make a version of 400 by 400 pixels of all art. See [Thumbnails](#thumbnails).
- `PRINT_ARTISTS_WITHOUT_ART` will print a list of all artists and their MBID for which no art is found.
- `PRINT_ARTISTS` will print a list of all artists and their MBID.
- `PRINT_ALBUMS` will print a list of all albums and the URL to the source of the art
- `PRINT_ALBUMS_WITHOUT_ART` will print a list of all albums that have no source for their MBID
- `DAEMON_MODE` output minimal progress to output folder in the file `status.json`

> Tip: you can export the output of `PRINT_ARTISTS` and `PRINT_ALBUMS` to a file. For example: `pnpm start > albums.txt`

## Performance

The application processes network-bound work with a bounded worker pool:

- Artist, album and image operations run in parallel, but at most `ART_DOWNLOADER_CONCURRENCY` tasks are active at once. Within each image lookup, providers are tried sequentially in configured priority order.
- If `ART_DOWNLOADER_CONCURRENCY` is missing, zero or invalid, the application uses `8`.
- The cache of downloaded art files is loaded once and retained in memory instead of reading the art directory for every MBID.
- The application waits until each download is complete, and made smaller when needed, before continuing.
- Requests are paced per hostname; each provider waits at least 100 milliseconds between starts.
- Deezer rate-limit responses no longer use separate provider sleeps; each provider uses the shared request limiter.
- A full run, without `TURBO_MODE`, also looks for larger art for albums whose art is 300 pixels or smaller. See [Small art](#small-art).
- Cached MBID maps and album maps are written completely before art processing continues.
- Album artwork is tried at full resolution from the Cover Art Archive first, then Deezer, then Last.fm. Albums without an MBID skip the Cover Art Archive and are searched by artist and title at Deezer, then Last.fm. Artist artwork uses Fanart.tv with the artist MBID first, then Deezer; Last.fm is never used as an artist-art provider.

These changes preserve the existing providers and output files; they only change concurrency and I/O timing.

## Small art

Every run without `TURBO_MODE` looks up all albums again whose art is 300 pixels or smaller. The providers are asked in their usual order, and the first art of 1000 pixels or more replaces what is there, or else the largest there is; without larger art, nothing changes. The new art has to look like the art it replaces, as a provider can have another album or edition. It is made smaller as any other art; see [Large art](#large-art).

A `cover.*` in an album folder is replaced along with it only when it is an exact copy of the old art, as this program writes it. Any other cover is left alone.

Last.fm gives art of 300 pixels, but often has the original too, which is used when it is there.

## Large art

Art of more than 1200 pixels wide or high is made to fit in 1200 by 1200 before it is saved, in the same file type and with the same proportions. If it is over 1 MB after that, it is saved with a message; over 5 MB it is not saved, and reported as failed.

Art that was downloaded before is left as it is, unless `SHRINK_ART` is set.

## Shrinking all art

With `SHRINK_ART` a run also goes over all art in `ART_FOLDER`, of artists and albums, after the downloads:

- Art of more than 1200 pixels wide or high is made to fit in 1200 by 1200.
- GIF and PNG are replaced by lossless WebP, which every modern browser shows. Of an animation only the first frame is left.
- Lossless WebP of more than 1 MB is replaced by WebP of quality 90, which looks the same and is a fraction of the size. That goes for the WebP an earlier run made too.
- Art with more than one file, such as a JPEG and a PNG, becomes one WebP, of the largest of them.
- Other art stays as it is, so another run has nothing left to do.

With `SHRINK_ONLY` a run does only this, and then updates the album folders. It still reads the music file, for where those are.

The files that are replaced are kept in `REPLACED_FOLDER` by the same name, to compare. They are never removed. Keep that folder outside `ART_FOLDER`.

A `cover.*` in an album folder that is an exact copy of the old art is replaced along with it; any other cover is left alone.

## Unused art

With `REMOVE_UNUSED` a run moves the art of artists and albums that are no longer in the music file from `ART_FOLDER` to `REMOVED_FOLDER`, after the downloads. Nothing is deleted from that folder: to get art back, move it to `ART_FOLDER` again. To free the space, empty the folder yourself.

- Art of an album that got an MBID later, and was named after its key before, is moved when there is art by that MBID.
- Only files named after an MBID or a key (16 hex characters) are moved. Any other file in `ART_FOLDER` is left alone.
- The thumbnails of art that is not used are deleted, as `THUMBNAILS` can make them again.
- With a music file without albums or artists, nothing is moved.
- A `cover.*` in an album folder is left alone.

To only clean up, set `SKIPARTISTS` and `SKIPALBUMS` too. The album folders are still updated then.

## Thumbnails

With `THUMBNAILS` a run ends with making a small version of the art of every artist and album in the music file, in the folder `400` in `ART_FOLDER`: `400/<name of the art>.webp`. The art itself stays as it is.

- A thumbnail is a square WebP of 400 by 400 pixels, or as large as the shortest side of the art when that is less.
- Art that is not square is cut: a cover around its middle, a photo of an artist around the part that stands out most.
- An artist or album that has no MBID in the music file any more, but had one in an earlier run, gets one of its art by that MBID.
- A run only makes the thumbnails that are missing, or older than their art. Art that was replaced gets a new one.
- Art with more than one file, such as a JPEG and a PNG, gets none until `SHRINK_ART` makes it one.

To make only the thumbnails, set `SKIPARTISTS` and `SKIPALBUMS` too. The album folders are still updated then.

## Output

Art is downloaded to `ART_FOLDER`, or `OUTPUT_FOLDER/art/` if `ART_FOLDER` is not specified in `.env`. Each file is named after the MBID of its artist or album; art for an album without an MBID is named after the album's key in the music file (16 hex characters, such as `b2d07e1f3a5c9d8b.jpg`).

The output files are stored in `OUTPUT_FOLDER`, or `./output` if `OUTPUT_FOLDER` is not specified in `.env`:

- `artists.json` a map of all cached artist <> MBID pairs found. This is used to speed up the process the next time you run the application.
- `albums.json` a map of all cached albums (`album artist|||title`) <> `{MBID, URL}` pairs found. For an album without an MBID, the URL of the art found by name is kept with `mbid: ""`, so a later run doesn't search again.
- `artists-without-art.json` a map of all artists <> MBID for which no art could be found, neither cached nor online, including artists without an MBID. You can use the MBID to save your art for example.

## Tests

```sh
pnpm test
```

The tests use `node --test` and the format 2 sample in `test/node-music.v2.json`.

## Credits

art-downloader is made by [Lucien Immink](https://github.com/lucienimmink).

Thanks to everyone who contributed:

- [SuomiKC123](https://github.com/SuomiKC123): reading the cache and output files from `OUTPUT_FOLDER` ([#143](https://github.com/lucienimmink/art-downloader/pull/143))

The art comes from these services:

- [Cover Art Archive](https://coverartarchive.org/): album art
- [Deezer](https://www.deezer.com/): album and artist art
- [Fanart.tv](https://fanart.tv/): artist art
- [Last.fm](https://www.last.fm/): album art

The MBIDs that identify artists and albums come from [MusicBrainz](https://musicbrainz.org/).
