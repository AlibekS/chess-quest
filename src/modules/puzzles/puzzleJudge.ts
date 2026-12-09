import { Chess } from 'chess.js';
import { stockfishClient, type EngineLine } from '../../workers/stockfishClient';

/**
 * How a move played in a puzzle is judged (same rules in every mode: puzzles, lessons, events, labyrinth):
 *  - 'correct'    — the move of the solution line; the line continues;
 *  - 'mate'       — any checkmating move (Lichess rule); the puzzle is solved;
 *  - 'equivalent' — a different move that the engine rates as good as the solution (a mate no longer than the
 *                   solution's, or the same winning score). The stored line no longer applies after it, so the
 *                   puzzle counts as solved at this point instead of playing a reply meant for another move;
 *  - 'wrong'      — anything else.
 */
export type PuzzleVerdict = 'correct' | 'mate' | 'equivalent' | 'wrong';

const MIN_WIN_CP = 200;
const TOLERANCE_CP = 60;

function toUci(m: { from: string; to: string; promotion?: string }): string {
  return `${m.from}${m.to}${m.promotion || ''}`;
}

/** Score of the position after the solver's move, from the solver's point of view; null if the engine failed */
async function solverScore(fenAfter: string): Promise<{ cp: number; mateIn?: number } | null> {
  const res = await stockfishClient.evaluatePosition(fenAfter, { depth: 16, movetimeMs: 1500, multiPv: 1 });
  const top: EngineLine | undefined = res.lines[0];
  if (!top || top.depth < 8) return null; // heuristic fallback, not a real search
  return {
    cp: -top.scoreCp,
    mateIn: top.mateIn !== undefined && top.mateIn <= 0 ? -top.mateIn : undefined,
  };
}

/**
 * Judge `played` (UCI) in the position `fenBefore` against the solution move `expected`.
 * Synchronous verdicts come first; the engine is only asked about a different, non-mating move.
 */
export async function judgePuzzleMove(fenBefore: string, played: string, expected: string | undefined): Promise<PuzzleVerdict> {
  if (expected && played === expected) return 'correct';
  const after = new Chess(fenBefore);
  try {
    after.move({ from: played.slice(0, 2), to: played.slice(2, 4), promotion: played[4] });
  } catch {
    return 'wrong';
  }
  if (after.isCheckmate()) return 'mate';
  if (!expected) return 'wrong';

  const ref = new Chess(fenBefore);
  try {
    ref.move({ from: expected.slice(0, 2), to: expected.slice(2, 4), promotion: expected[4] });
  } catch {
    // The stored line is broken here: accept a move the engine finds clearly winning
    const mine = await solverScore(after.fen()).catch(() => null);
    return mine && (mine.mateIn !== undefined || mine.cp >= MIN_WIN_CP * 2) ? 'equivalent' : 'wrong';
  }
  // Same position (e.g. different promotion piece is NOT the same; transpositions are)
  if (ref.fen().split(' ').slice(0, 4).join(' ') === after.fen().split(' ').slice(0, 4).join(' ')) return 'equivalent';

  try {
    const [mine, theirs] = [await solverScore(after.fen()), await solverScore(ref.fen())];
    if (!mine || !theirs) return 'wrong';
    if (theirs.mateIn !== undefined) {
      return mine.mateIn !== undefined && mine.mateIn <= theirs.mateIn ? 'equivalent' : 'wrong';
    }
    if (mine.mateIn !== undefined) return 'equivalent';
    return mine.cp >= theirs.cp - TOLERANCE_CP && mine.cp >= Math.min(MIN_WIN_CP, theirs.cp - TOLERANCE_CP)
      ? 'equivalent'
      : 'wrong';
  } catch {
    return 'wrong';
  }
}

export { toUci };

let judging = false;

/**
 * Judge a move made on a puzzle board without touching `chess`. Returns null if the move is illegal or another
 * judgement is still running (the engine can take a second for an alternative move).
 * The caller applies `uci` to its board only when the verdict is not 'wrong'; for 'mate' and 'equivalent'
 * the puzzle is solved at this point (see PuzzleVerdict).
 */
export async function judgeBoardMove(
  chess: Chess,
  from: string,
  to: string,
  promotion: string | undefined,
  expected: string | undefined
): Promise<{ verdict: PuzzleVerdict; uci: string; fenBefore: string } | null> {
  if (judging) return null;
  const fenBefore = chess.fen();
  const probe = new Chess(fenBefore);
  let uci: string;
  try {
    uci = toUci(probe.move({ from, to, promotion }));
  } catch {
    return null;
  }
  if (uci === expected) return { verdict: 'correct', uci, fenBefore };
  if (probe.isCheckmate()) return { verdict: 'mate', uci, fenBefore };
  judging = true;
  try {
    return { verdict: await judgePuzzleMove(fenBefore, uci, expected), uci, fenBefore };
  } finally {
    judging = false;
  }
}
