# Art-downloader

Download artist and album art based on their [MBID](https://musicbrainz.org/). This Node.js program reads the music file written by [scanner.py](https://github.com/lucienimmink/scanner.py) 3 or later (format 2, `node-music.v2.json`), as used by [JSMusicDB](https://www.jsmusicdb.com). MBIDs are the `mbid` of each artist and album in the music file; a run does not look them up, and never writes to the music file. To look one up yourself, see [Looking up an MBID](#looking-up-an-mbid). For each artist and album with an MBID, providers such as [fanart](https://fanart.tv/) and [Deezer](https://www.deezer.com/) are queried to find art. Albums without an MBID get art by name from Deezer, Last.fm and iTunes. Artists without an MBID are skipped.

art-downloader 2 does not read format 1 (`node-music.json`, written by scanner.py 2 and earlier); it stops with a message when given one.

## Contents

- [Getting started](#getting-started)
- [Config](#config)
- [Options](#options)
- [Looking up an MBID](#looking-up-an-mbid)
- [Output](#output)
- [Album folders](#album-folders)
- [Tests](#tests)
- [Documentation](#documentation)
- [Credits](#credits)

## Getting started

You need [Node.js](https://nodejs.org/) 26 and [pnpm](https://pnpm.io/) 12.

```sh
git clone https://github.com/lucienimmink/art-downloader.git
cd art-downloader
pnpm install
```

Make a file `.env` in that folder, with at least your API keys, `MUSIC_FILE` and `SOURCE_BASE`; see [Config](#config). Then start a run:

```sh
pnpm start
```

A run looks for the art that is missing, downloads it, and puts a cover in the album folders. Run it again after each scan of your music: art that is there already is not downloaded again.

## Config

The following variables should be set in `.env`:

- `LASTFMAPIKEY`: your last.fm API key. Used as a fallback provider for album art, and needed to search art by name for albums without an MBID.
- `FANARTAPIKEY`: your fanart API key. Used for looking up missing art at fanart.
- `OUTPUT_FOLDER`: _optional_ the output folder for cache and status files.
- `ART_FOLDER`: _optional_ the output folder for the art images; defaults to `OUTPUT_FOLDER/art/`.
- `REPLACED_FOLDER`: _optional_ where `SHRINK_ART` keeps the files it replaces; defaults to `OUTPUT_FOLDER/replaced/`.
- `REMOVED_FOLDER`: _optional_ where `REMOVE_UNUSED` puts the art it removes; defaults to `OUTPUT_FOLDER/removed/`.
- `MUSIC_FILE`: _optional_ full path to your format 2 [music file](https://github.com/lucienimmink/scanner.py), written by scanner.py 3 or later; defaults to `src/node-music.v2.json`.
- `SOURCE_BASE`: the music folder the scanner scanned; the `folder` of each album in `MUSIC_FILE` is relative to it. Needed to write `cover.*` to the [album folders](#album-folders).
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
- `SHRINK_ART` make all art there is fit in 1200 by 1200 pixels, and GIF and PNG into WebP. See [Shrinking all art](docs/ART.md#shrinking-all-art).
- `SHRINK_ONLY` do only that: nothing is looked up or downloaded.
- `REMOVE_UNUSED` move art that no artist or album in the music file uses to `REMOVED_FOLDER`. See [Unused art](docs/ART.md#unused-art).
- `THUMBNAILS` also make a version of 400 by 400 pixels of all art. See [Thumbnails](docs/ART.md#thumbnails).
- `WRITE_SOURCE` only put covers in the album folders: nothing is looked up or downloaded. See [Album folders](#album-folders).
- `PRINT_ARTISTS_WITHOUT_ART` will print a list of all artists and their MBID for which no art is found.
- `PRINT_ARTISTS` will print a list of all artists and their MBID.
- `PRINT_ALBUMS` will print a list of all albums and the URL to the source of the art
- `PRINT_ALBUMS_WITHOUT_ART` will print a list of all albums that have no source for their MBID
- `DAEMON_MODE` output minimal progress to output folder in the file `status.json`

The `PRINT_` options print what an earlier run found, and do nothing else.

> Tip: you can export the output of `PRINT_ARTISTS` and `PRINT_ALBUMS` to a file. For example: `pnpm start > albums.txt`

## Looking up an MBID

```sh
pnpm mbid "The Gathering"
pnpm mbid "The Gathering" Afterwords
```

The first gives the MBID of an artist, the second that of an album. Put quotes around a name of more than one word. Case, accents and a leading _The_ do not matter, and a part of the name will do.

It looks in your music file first: art is named after the MBID there. For an album without one, it shows the name its art has instead. What is not in the music file, or has no MBID there, is searched at MusicBrainz, which shows up to 10 matches. For an album those are its editions, each with an MBID of its own.

Nothing is downloaded or written. The exit code is 0 when there is an MBID, and 1 when there is none.

## Output

Art is downloaded to `ART_FOLDER`, or `OUTPUT_FOLDER/art/` if `ART_FOLDER` is not specified in `.env`. Each file is named after the MBID of its artist or album; art for an album without an MBID is named after the album's key in the music file (16 hex characters, such as `b2d07e1f3a5c9d8b.jpg`).

The output files are stored in `OUTPUT_FOLDER`, or `./output` if `OUTPUT_FOLDER` is not specified in `.env`:

- `artists.json` a map of all cached artist <> MBID pairs found. This is used to speed up the process the next time you run the application.
- `albums.json` a map of all cached albums (`album artist|||title`) <> `{MBID, URL}` pairs found. For an album without an MBID, the URL of the art found by name is kept with `mbid: ""`, so a later run doesn't search again.
- `artists-without-art.json` a map of all artists <> MBID for which no art could be found, neither cached nor online, including artists without an MBID. You can use the MBID to save your art for example.
- `albums-without-art.json` the same for albums.
- `status.json` the progress of a run with `DAEMON_MODE`. It ends with `{"status":"done"}`, or with `"status":"error"` and the message when the music file can't be read.

## Album folders

Every run ends with the album folders: the art of an album is copied to its folder as `cover.*`, unless there is a cover of that file type already. A cover of your own is never overwritten. This needs write access to the music folder. Without `SOURCE_BASE` the run stops here with exit code 1; the art itself has been downloaded by then. Folders that are not found are reported and skipped.

## Tests

```sh
pnpm test
```

The tests use `node --test` and the format 2 sample in `test/node-music.v2.json`.

## Documentation

| Document                           | What it covers                                                      |
| ---------------------------------- | ------------------------------------------------------------------- |
| [How art is kept](docs/ART.md)     | Replacing small art, shrinking large art, unused art and thumbnails |
| [Performance](docs/PERFORMANCE.md) | What runs at once, and how providers are spared                     |

## Credits

art-downloader is made by [Lucien Immink](https://github.com/lucienimmink).

Thanks to everyone who contributed:

- [SuomiKC123](https://github.com/SuomiKC123): reading the cache and output files from `OUTPUT_FOLDER` ([#143](https://github.com/lucienimmink/art-downloader/pull/143))

The art comes from these services:

- [Cover Art Archive](https://coverartarchive.org/): album art
- [Deezer](https://www.deezer.com/): album and artist art
- [Fanart.tv](https://fanart.tv/): artist art
- [iTunes](https://www.apple.com/itunes/): album art
- [Last.fm](https://www.last.fm/): album art

The MBIDs that identify artists and albums come from [MusicBrainz](https://musicbrainz.org/).
