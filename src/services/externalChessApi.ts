import type { ExternalRatingSnapshot } from '../types/models';

export interface ImportedGamePreview {
  id: string;
  platform: 'chess.com' | 'lichess';
  pgn: string;
  white: string;
  black: string;
  playerColor: 'w' | 'b';
  result: string;
  openingName: string;
  timeClass: string;
  url: string;
  playedAt: number;
}

export const ATALLUM_DEFAULT_SNAPSHOT: ExternalRatingSnapshot = {
  id: 'ext-atallum',
  userId: 'profile-atallum',
  fetchedAt: Date.now(),
  chessCom: {
    username: 'Atallum',
    rapid: 1545,
    rapidBest: 1694,
    blitz: 1385,
    blitzBest: 1811,
    bullet: 1245,
    tacticsBest: 1851,
    puzzleRushBest: 21,
  },
  lichess: {
    username: 'Atallum',
    rapid: 1810,
    blitz: 1578,
    bullet: 1645,
    puzzle: 1835,
    totalGames: 1282,
  },
  recentOpeningStats: [
    { eco: 'C50', name: 'Итальянская партия', games: 42, winRate: 57, color: 'w' },
    { eco: 'B20', name: 'Сицилианская защита', games: 36, winRate: 49, color: 'b' },
    { eco: 'D00', name: 'Лондонская система', games: 29, winRate: 54, color: 'w' },
    { eco: 'B10', name: 'Защита Каро-Канн', games: 24, winRate: 52, color: 'b' },
  ],
  source: 'cached_fallback',
};

export async function fetchExternalRatings(
  chessComNick = 'Atallum',
  lichessNick = 'Atallum',
  userId = 'profile-atallum'
): Promise<ExternalRatingSnapshot> {
  try {
    const [ccRes, liRes] = await Promise.all([
      fetch(`https://api.chess.com/pub/player/${encodeURIComponent(chessComNick.toLowerCase())}/stats`),
      fetch(`https://lichess.org/api/user/${encodeURIComponent(lichessNick)}`),
    ]);

    if (!ccRes.ok && !liRes.ok) {
      return { ...ATALLUM_DEFAULT_SNAPSHOT, userId };
    }

    const cc = ccRes.ok ? await ccRes.json() : null;
    const li = liRes.ok ? await liRes.json() : null;

    return {
      id: `ext-${userId}`,
      userId,
      fetchedAt: Date.now(),
      chessCom: {
        username: chessComNick,
        rapid: cc?.chess_rapid?.last?.rating ?? ATALLUM_DEFAULT_SNAPSHOT.chessCom.rapid,
        rapidBest: cc?.chess_rapid?.best?.rating ?? ATALLUM_DEFAULT_SNAPSHOT.chessCom.rapidBest,
        blitz: cc?.chess_blitz?.last?.rating ?? ATALLUM_DEFAULT_SNAPSHOT.chessCom.blitz,
        blitzBest: cc?.chess_blitz?.best?.rating ?? ATALLUM_DEFAULT_SNAPSHOT.chessCom.blitzBest,
        bullet: cc?.chess_bullet?.last?.rating ?? ATALLUM_DEFAULT_SNAPSHOT.chessCom.bullet,
        tacticsBest: cc?.tactics?.highest?.rating ?? ATALLUM_DEFAULT_SNAPSHOT.chessCom.tacticsBest,
        puzzleRushBest: cc?.puzzle_rush?.best?.score ?? ATALLUM_DEFAULT_SNAPSHOT.chessCom.puzzleRushBest,
      },
      lichess: {
        username: lichessNick,
        rapid: li?.perfs?.rapid?.rating ?? ATALLUM_DEFAULT_SNAPSHOT.lichess.rapid,
        blitz: li?.perfs?.blitz?.rating ?? ATALLUM_DEFAULT_SNAPSHOT.lichess.blitz,
        bullet: li?.perfs?.bullet?.rating ?? ATALLUM_DEFAULT_SNAPSHOT.lichess.bullet,
        puzzle: li?.perfs?.puzzle?.rating ?? ATALLUM_DEFAULT_SNAPSHOT.lichess.puzzle,
        totalGames: li?.count?.all ?? ATALLUM_DEFAULT_SNAPSHOT.lichess.totalGames,
      },
      recentOpeningStats: ATALLUM_DEFAULT_SNAPSHOT.recentOpeningStats,
      source: 'live',
    };
  } catch {
    return { ...ATALLUM_DEFAULT_SNAPSHOT, userId };
  }
}

export async function fetchRecentExternalGames(
  chessComNick = 'Atallum',
  lichessNick = 'Atallum',
  limit = 16
): Promise<ImportedGamePreview[]> {
  const games: ImportedGamePreview[] = [];

  try {
    const liRes = await fetch(
      `https://lichess.org/api/games/user/${encodeURIComponent(lichessNick)}?max=${Math.min(limit, 20)}&pgnInJson=true&opening=true`,
      { headers: { Accept: 'application/x-ndjson' } }
    );
    if (liRes.ok) {
      const text = await liRes.text();
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          const g = JSON.parse(line);
          if (!g.pgn) continue;
          const white = g.players?.white?.user?.name ?? 'White';
          const black = g.players?.black?.user?.name ?? 'Black';
          const isWhite = white.toLowerCase() === lichessNick.toLowerCase();
          games.push({
            id: `li-${g.id}`,
            platform: 'lichess',
            pgn: g.pgn,
            white,
            black,
            playerColor: isWhite ? 'w' : 'b',
            result: g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '1/2-1/2',
            openingName: g.opening?.name ?? 'Неизвестный дебют',
            timeClass: g.speed ?? 'rapid',
            url: `https://lichess.org/${g.id}`,
            playedAt: g.createdAt ?? Date.now(),
          });
        } catch {
          // ignore malformed ndjson row
        }
      }
    }
  } catch {
    // ignore network failure
  }

  try {
    const archRes = await fetch(
      `https://api.chess.com/pub/player/${encodeURIComponent(chessComNick.toLowerCase())}/games/archives`
    );
    if (archRes.ok) {
      const { archives } = (await archRes.json()) as { archives?: string[] };
      if (archives && archives.length > 0) {
        const latestUrl = archives[archives.length - 1];
        const mRes = await fetch(latestUrl);
        if (mRes.ok) {
          const data = (await mRes.json()) as { games?: Array<Record<string, unknown>> };
          const ccGames = (data.games ?? []).slice(-12).reverse();
          for (const g of ccGames) {
            if (!g.pgn || typeof g.pgn !== 'string') continue;
            const whiteObj = g.white as { username?: string; result?: string } | undefined;
            const blackObj = g.black as { username?: string; result?: string } | undefined;
            const white = whiteObj?.username ?? 'White';
            const black = blackObj?.username ?? 'Black';
            const isWhite = white.toLowerCase() === chessComNick.toLowerCase();
            const ecoMatch = g.pgn.match(/\[ECOUrl "https:\/\/www\.chess\.com\/openings\/([^"]+)"\]/);
            const openingName = ecoMatch ? ecoMatch[1].replace(/-/g, ' ') : 'Партия Chess.com';
            games.push({
              id: `cc-${String(g.uuid ?? g.end_time ?? Math.random())}`,
              platform: 'chess.com',
              pgn: g.pgn,
              white,
              black,
              playerColor: isWhite ? 'w' : 'b',
              result:
                whiteObj?.result === 'win'
                  ? '1-0'
                  : blackObj?.result === 'win'
                    ? '0-1'
                    : '1/2-1/2',
              openingName,
              timeClass: String(g.time_class ?? 'rapid'),
              url: String(g.url ?? 'https://www.chess.com'),
              playedAt: Number(g.end_time ?? Date.now() / 1000) * 1000,
            });
          }
        }
      }
    }
  } catch {
    // ignore network failure
  }

  return games.sort((a, b) => b.playedAt - a.playedAt).slice(0, limit);
}
