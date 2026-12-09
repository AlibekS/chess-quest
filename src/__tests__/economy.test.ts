import { describe, expect, it } from 'vitest';
import {
  applyDailySoftCap,
  canRefundPurchase,
  computePuzzleCoins,
  computePuzzleXp,
  computeWalletBalanceFromLedger,
  getLevelFromXp,
} from '../modules/economy/EconomyEngine';
import type { WalletTransaction } from '../types/models';

describe('EconomyEngine XP, Knowledge Coins & Refunds', () => {
  it('awards more XP for harder puzzles and prevents low-rating farming', () => {
    const hardXp = computePuzzleXp({
      puzzleChessComEq: 1800,
      playerChessComRating: 1500,
      streak: 3,
      hintsUsed: 0,
    });
    const easyXp = computePuzzleXp({
      puzzleChessComEq: 1000,
      playerChessComRating: 1500,
      streak: 0,
      hintsUsed: 0,
    });
    expect(hardXp).toBeGreaterThan(easyXp * 3);

    const easyCoins = computePuzzleCoins({
      puzzleChessComEq: 1100,
      playerChessComRating: 1550,
      hintsUsed: 0,
    });
    const hardCoins = computePuzzleCoins({
      puzzleChessComEq: 1750,
      playerChessComRating: 1550,
      hintsUsed: 0,
    });
    expect(hardCoins).toBeGreaterThanOrEqual(4);
    expect(easyCoins).toBe(1);
  });

  it('applies 30% soft cap after 250 daily coins without blocking earnings', () => {
    const beforeCap = applyDailySoftCap(10, 100);
    expect(beforeCap.awarded).toBe(10);
    expect(beforeCap.softCapped).toBe(false);

    const afterCap = applyDailySoftCap(20, 260);
    expect(afterCap.awarded).toBe(6);
    expect(afterCap.softCapped).toBe(true);
  });

  it('matches wallet balance strictly against ledger transactions', () => {
    const txs: WalletTransaction[] = [
      { id: '1', userId: 'u', type: 'earn', amount: 50, reason: 'lesson', ts: 1 },
      { id: '2', userId: 'u', type: 'spend', amount: 80, reason: 'skin', ts: 2 },
      { id: '3', userId: 'u', type: 'refund', amount: 80, reason: 'refund', ts: 3 },
      { id: '4', userId: 'u', type: 'earn', amount: 30, reason: 'quest', ts: 4 },
    ];
    expect(computeWalletBalanceFromLedger(txs, 120)).toBe(200);
  });

  it('supports 10-minute refund window and piece rank progression', () => {
    const now = 1_000_000;
    expect(canRefundPurchase(now - 5 * 60_000, now)).toBe(true);
    expect(canRefundPurchase(now - 11 * 60_000, now)).toBe(false);

    expect(getLevelFromXp(0).rankNameRu).toBe('Пешка');
    expect(getLevelFromXp(25000).level).toBeGreaterThanOrEqual(25);
  });
});
