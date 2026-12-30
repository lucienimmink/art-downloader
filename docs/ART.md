# How art is kept

[← README](../README.md)

- [Small art](#small-art)
- [Large art](#large-art)
- [Shrinking all art](#shrinking-all-art)
- [Unused art](#unused-art)
- [Thumbnails](#thumbnails)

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
