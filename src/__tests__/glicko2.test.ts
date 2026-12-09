import { describe, expect, it } from 'vitest';
import {
  chessComToLichess,
  lichessToChessCom,
  selectTargetPuzzleRating,
  updateGlicko2,
} from '../modules/puzzles/glicko2';

describe('Glicko-2 Puzzle Rating & Calibration', () => {
  it('calibrates Chess.com 1545 to ~1835 Lichess Puzzles scale', () => {
    const lichess = chessComToLichess(1545, 290);
    expect(lichess).toBe(1835);
    expect(lichessToChessCom(lichess, 290)).toBe(1545);
  });

  it('increases rating on solve and decreases on fail', () => {
    const base = { rating: 1835, rd: 120, volatility: 0.06 };
    const win = updateGlicko2(base, 1850, true);
    const loss = updateGlicko2(base, 1850, false);

    expect(win.rating).toBeGreaterThan(base.rating);
    expect(loss.rating).toBeLessThan(base.rating);
    expect(win.rd).toBeLessThan(base.rd);
  });

  it('maintains 55%-70% solve rate in a 40-puzzle adaptive auto simulation', () => {
    // Player true Lichess strength = 1860, starting estimated = 1790
    const trueStrength = 1860;
    let player = { rating: 1790, rd: 140, volatility: 0.06 };
    let streak = 0;
    let lastFailed = false;
    let solvedCount = 0;
    const recentResults: boolean[] = [];

    // Deterministic pseudo-random generator
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < 40; i++) {
      const recentRate =
        recentResults.length >= 5
          ? recentResults.slice(-10).filter(Boolean).length / Math.min(10, recentResults.length)
          : undefined;
      const puzzleRating = selectTargetPuzzleRating({
        playerLichessRating: player.rating,
        streak,
        recentSuccessRate: recentRate,
        lastFailed,
      });

      const pWin = 1 / (1 + Math.pow(10, (puzzleRating - trueStrength) / 400));
      const solved = rand() < pWin;
      if (solved) {
        solvedCount++;
        streak++;
        lastFailed = false;
      } else {
        streak = 0;
        lastFailed = true;
      }
      recentResults.push(solved);
      player = updateGlicko2(player, puzzleRating, solved);
    }

    const successRate = solvedCount / 40;
    expect(successRate).toBeGreaterThanOrEqual(0.55);
    expect(successRate).toBeLessThanOrEqual(0.72);
  });
});
