# Plan: read format 2 of the music file

Status: done, released in 2.0.0. Kept for the reasons behind it; the
[README](README.md) describes how it works now. Part of the move to format 2 described in scanner.py's
`fileformat-plan.md`; scanner.py 3.0.0 writes format 2 already.

## Why

scanner.py 3.0.0 writes `node-music.v2.json` and no longer writes
`node-music.json`. art-downloader reads the old flat track list, so after the
upgrade it finds no music file, or, pointed at the new one, no artists or
albums. The new file already has what art-downloader needs: one entry per
artist and per album, each with its MusicBrainz ID (`mbid`) when the scanner
knows it, and the folder of each album.

art-downloader stays a reader: no MusicBrainz lookups (gone since commit
61b160b) and no writes to the music file (gone since commit db3916a). The
scanner owns the IDs and looks up missing ones after every scan. (Since 2.5.0
`pnpm mbid` can look one up by hand; a run still doesn't.)

## Format 2, the parts art-downloader uses

```javascript
{
  "version": 2,
  "artists": {
    "a7f3c1d2e4b5a6c7": { "name": "Anneke van Giersbergen", "mbid": "…" }
  },
  "albums": {
    "b2d07e1f3a5c9d8b": {
      "title": "In Parallel",
      "credit": "Anneke van Giersbergen & Danny Cavanagh",
      "artists": ["a7f3c1d2e4b5a6c7", "c19e0b2a3d4f5e6a"],
      "mbid": "…",
      "folder": "Anneke/In Parallel",
      "tracks": [ … ]
    }
  }
}
```

- `mbid` is left out when there is none.
- `folder` is relative to the music folder, with `/` and no leading slash.
  It is `""` for files at the top of the library. For an album split into
  `CD1/` and `CD2/` it is the parent folder.
- `credit` is the album artist as displayed. `title` is left out for tracks
  without an album tag.
- The full description is in scanner.py's README.

## What changes

### Reading the file (`modules/read.js`)

- `MUSIC_FILE` defaults to `src/node-music.v2.json`.
- Parse the file once, in `index.js`, and pass the object on, instead of
  passing the text to each `populate*Map`, which parse it again.
- A file without `"version": 2` stops the program with a clear message:
  "This is a format 1 music file; art-downloader 2 needs scanner.py 3 or
  later".
- `populateArtistMap`: one entry per artist in `artists`, name → `mbid`.
  The `extract*FromLine` helpers and their `albumartist || artist` rules go.
- `populateAlbumMap`: one entry per album in `albums`, keyed
  `credit|||title` as now, so `output/albums.json` from 1.x stays valid.
  The value stays `JSON.stringify({ mbid })`, or `null` without an ID.
- `populateAlbumPathMap`: album `mbid` → `SOURCE_BASE + folder`. Join with a
  `/` unless `folder` is `""`. 1.x cut the file name off `path`, which went
  wrong for albums split into disc folders: each disc got its own entry,
  and only the last one won.

### Albums without an ID

Today `getArtForAlbums` (`modules/fetch.js`) skips every album without an
`mbid`. About 350 of the maintainer's 2,437 albums have none. Add the name
search back for them:

1. For an album without `mbid`, ask the providers that search by name:
   Deezer, then Last.fm (`fetchArtForAlbum({ artist, album })` without
   `id`). The Cover Art Archive needs an ID and is skipped.
2. Name the downloaded file after the album key from the music file
   (`b2d07e1f3a5c9d8b.jpg`), as there is no ID to name it after.
3. Keep the URL in `output/albums.json` under `credit|||title`, with
   `mbid: ""`, so a later run doesn't search again.
4. `populateAlbumPathMap` maps the album key to the folder for these
   albums, so `cover.*` is written for them too.

`isAlreadyDownloaded` matches a file name that *contains* the ID. Album
keys are 16 hex characters and IDs are UUIDs, so they can't match each
other, but match the whole name before the extension instead, to be sure.

JSMusicDB asks node-mp3stream's art cache (`/data/cache/`) for art by
`mbid` only. Its v2 plan has it ask by album key for an album without
`mbid`, so these files show in the app. Until then they serve as `cover.*`
in the album folder.

### Artists

Artists without `mbid` are skipped, as now: Fanart.tv needs an ID, and
Deezer's artist search by name picks the wrong artist too often. They are
listed in `artists-without-art.json`, and `PRINT_ARTISTS_WITHOUT_ART` shows
them.

Albums link to all of their artists, so an artist who only has collab
albums is now in the map too. The Various Artists entry carries
MusicBrainz' own ID (`89ad4ac3-…`); skip it, as it has no art.

### Output files

| File | Change |
| --- | --- |
| `artists.json`, `albums.json` | Same shape; `albums.json` also holds albums without an ID |
| `artists-without-art.json`, `albums-without-art.json` | Same |
| `status.json` | Same |
| `ART_FOLDER` | Also gets files named after album keys |

### Documentation

- README: say that `MUSIC_FILE` is format 2 from scanner.py 3 or later, with
  the new default. Correct "MBIDs are read from the music file (`artistmbid`,
  `albummbid`)": they are the `mbid` of each artist and album.
- README: albums without an MBID get art by name from Deezer and Last.fm;
  `LASTFMAPIKEY` is needed for that.
- Replace `test/node-music.json` with a format 2 sample (`test/node-music.v2.json`):
  an album with an ID, one without, a collab with two artists, an album in
  `CD1/`/`CD2/`, and an album at the top of the library (`folder: ""`).

## Tests

There is no test runner yet. Add `node --test` with tests for:

- the artist, album and path maps from the sample file
- a format 1 file is refused with the message above
- `folder: ""` gives `SOURCE_BASE` without a trailing `//`
- a split album gives one path, the parent folder
- an album without an ID is searched by name and named after its key

## Release

art-downloader 2.0.0: it no longer reads format 1. Release it after
scanner.py 3.0.0; it doesn't depend on node-mp3stream or JSMusicDB.
