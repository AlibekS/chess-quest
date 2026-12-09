# Lichess sound sets

The `sfx`, `piano` and `nes` sound sets in this folder are copied unmodified from
[lichess-org/lila](https://github.com/lichess-org/lila/tree/master/public/sound)
(`public/sound/<set>/`).

Author: [Enigmahack](https://github.com/Enigmahack)
License: GNU Affero General Public License v3.0 or later (AGPLv3+), as stated in
lila's [COPYING.md](https://github.com/lichess-org/lila/blob/master/COPYING.md).

The classic Lichess `standard` set is listed in lila's COPYING.md without a free
license, so it is intentionally not included here.

## Lichess "standard" set (not bundled)

The classic Lichess sounds (`public/sound/standard/` in lila) are not freely licensed, so they are
**not included in this repository**. The app streams them at runtime from the lila repository on
GitHub (pinned commit), for personal use only, and the service worker caches them for offline play.
Until they are cached, the bundled SFX set is played instead.
