# Performance

[← README](../README.md)

The application processes network-bound work with a bounded worker pool:

- Artist, album and image operations run in parallel, but at most `ART_DOWNLOADER_CONCURRENCY` tasks are active at once. Within each image lookup, providers are tried sequentially in configured priority order.
- If `ART_DOWNLOADER_CONCURRENCY` is missing, zero or invalid, the application uses `8`.
- The cache of downloaded art files is loaded once and retained in memory instead of reading the art directory for every MBID.
- The application waits until each download is complete, and made smaller when needed, before continuing.
- Requests are paced per hostname; each provider waits at least 100 milliseconds between starts, and iTunes 3 seconds, as it allows about 20 calls a minute.
- Every provider uses that same request limiter to look up art; none has waits of its own.
- A full run, without `TURBO_MODE`, also looks for larger art for albums whose art is 300 pixels or smaller. See [Small art](ART.md#small-art).
- Cached MBID maps and album maps are written completely before art processing continues.
- Album artwork is tried at full resolution from the Cover Art Archive first, then Deezer, then Last.fm, then iTunes. Albums without an MBID skip the Cover Art Archive and are searched by artist and title at Deezer, then Last.fm, then iTunes. Artist artwork uses Fanart.tv with the artist MBID first, then Deezer; Last.fm is never used as an artist-art provider.

`pnpm mbid` uses the same request limiter for MusicBrainz. It sends one request at most, and waits up to 10 seconds for the answer.
