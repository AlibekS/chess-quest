import { Chess } from 'chess.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Engine scores are looked up by FEN (side to move's point of view, as Stockfish reports them)
const scores = new Map<string, { scoreCp: number; mateIn?: number }>();
vi.mock('../workers/stockfishClient', () => ({
  stockfishClient: {
    evaluatePosition: vi.fn(async (fen: string) => {
      const s = scores.get(fen.split(' ').slice(0, 4).join(' '));
      return { bestMove: '', scoreCpWhite: 0, lines: s ? [{ multipv: 1, depth: 18, pv: [], ...s }] : [] };
    }),
  },
}));

import { judgeBoardMove, judgePuzzleMove } from '../modules/puzzles/puzzleJudge';

const key = (fen: string, uci: string) => {
  const c = new Chess(fen);
  c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return c.fen().split(' ').slice(0, 4).join(' ');
};

describe('puzzle move judge', () => {
  beforeEach(() => scores.clear());

  it('accepts the solution move and any mate without asking the engine', async () => {
    // Back-rank mate: Rd8# (expected) — Rd8 is the only mate here, but a mate is accepted whatever is stored
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    expect(await judgePuzzleMove(fen, 'd1d8', 'd1d8')).toBe('correct');
    expect(await judgePuzzleMove(fen, 'd1d8', 'g1f1')).toBe('mate');
  });

  it('accepts an alternative only when the engine rates it as good as the solution', async () => {
    // K+P vs K: after Kd6 Kf7 both Kd7 (solution) and nothing else wins; e8=Q+?? just draws
    const fen = '8/4Pk2/3K4/8/8/8/8/8 w - - 0 1';
    scores.set(key(fen, 'd6d7'), { scoreCp: -10000 + 50 * 12, mateIn: -12 }); // black to move, gets mated
    scores.set(key(fen, 'e7e8q'), { scoreCp: 0 }); // Kxe8 draws
    scores.set(key(fen, 'd6c7'), { scoreCp: -10000 + 50 * 14, mateIn: -14 }); // slower mate
    expect(await judgePuzzleMove(fen, 'e7e8q', 'd6d7')).toBe('wrong');
    expect(await judgePuzzleMove(fen, 'd6c7', 'd6d7')).toBe('wrong'); // longer than the solution's mate

    // Two equally winning moves (symmetry): Kd6 and Kf6 from e6 both win
    const fen2 = '4k3/4P3/4K3/8/8/8/8/8 w - - 0 1';
    scores.set(key(fen2, 'e6d6'), { scoreCp: -9500, mateIn: -9 });
    scores.set(key(fen2, 'e6f6'), { scoreCp: -9500, mateIn: -9 });
    expect(await judgePuzzleMove(fen2, 'e6f6', 'e6d6')).toBe('equivalent');
  });

  it('rejects an alternative when the engine is unavailable', async () => {
    const fen = '4k3/4P3/4K3/8/8/8/8/8 w - - 0 1';
    expect(await judgePuzzleMove(fen, 'e6f6', 'e6d6')).toBe('wrong');
  });

  it('judgeBoardMove does not touch the board and rejects illegal moves', async () => {
    const chess = new Chess('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
    const before = chess.fen();
    expect(await judgeBoardMove(chess, 'd1', 'd8', undefined, 'd1d8')).toMatchObject({ verdict: 'correct', uci: 'd1d8' });
    expect(await judgeBoardMove(chess, 'd1', 'h5', undefined, 'd1d8')).toBeNull();
    expect(chess.fen()).toBe(before);
  });
});
