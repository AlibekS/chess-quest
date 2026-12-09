import type { WalletTransaction } from '../../types/models';

export const DAILY_SOFT_CAP_COINS = 250;
export const REFUND_WINDOW_MS = 10 * 60 * 1000;

export function getLevelFromXp(xp: number): {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPct: number;
  rankNameRu: string;
  rankPiece: string;
} {
  let level = 1;
  let totalRequired = 0;
  while (level < 100) {
    const stepCost = Math.round(90 + level * 22);
    if (xp < totalRequired + stepCost) {
      const currentLevelXp = xp - totalRequired;
      return {
        level,
        currentLevelXp,
        nextLevelXp: stepCost,
        progressPct: Math.min(100, Math.round((currentLevelXp / stepCost) * 100)),
        ...getRankForLevel(level),
      };
    }
    totalRequired += stepCost;
    level++;
  }
  return {
    level: 100,
    currentLevelXp: 0,
    nextLevelXp: 1,
    progressPct: 100,
    ...getRankForLevel(100),
  };
}

export function getRankForLevel(level: number): { rankNameRu: string; rankPiece: string } {
  if (level >= 90) return { rankNameRu: 'Король', rankPiece: '♔' };
  if (level >= 70) return { rankNameRu: 'Ферзь', rankPiece: '♕' };
  if (level >= 45) return { rankNameRu: 'Ладья', rankPiece: '♖' };
  if (level >= 25) return { rankNameRu: 'Слон', rankPiece: '♗' };
  if (level >= 10) return { rankNameRu: 'Конь', rankPiece: '♘' };
  return { rankNameRu: 'Пешка', rankPiece: '♙' };
}

export function computePuzzleXp(params: {
  puzzleChessComEq: number;
  playerChessComRating: number;
  streak: number;
  hintsUsed: number;
  modeMultiplier?: number;
}): number {
  const diffRatio = 1 + (params.puzzleChessComEq - params.playerChessComRating) / 400;
  const difficultyMult = Math.max(0.3, Math.min(2.5, diffRatio));
  const streakBonus = 1 + Math.min(0.6, Math.max(0, params.streak) * 0.06);
  const hintPenalty = params.hintsUsed * 3;
  const modeMult = params.modeMultiplier ?? 1;
  return Math.max(3, Math.round(10 * difficultyMult * streakBonus * modeMult) - hintPenalty);
}

export function computePuzzleCoins(params: {
  puzzleChessComEq: number;
  playerChessComRating: number;
  hintsUsed: number;
  modeMultiplier?: number;
}): number {
  const diff = params.puzzleChessComEq - params.playerChessComRating;
  let base = 2;
  if (diff >= 150) base = 5;
  else if (diff >= 50) base = 4;
  else if (diff >= -60) base = 3;
  else if (diff < -200) base = 1;
  const adjusted = Math.round(base * (params.modeMultiplier ?? 1)) - params.hintsUsed;
  return Math.max(1, adjusted);
}

export function applyDailySoftCap(
  rawCoins: number,
  alreadyEarnedToday: number
): { awarded: number; softCapped: boolean } {
  if (rawCoins <= 0) return { awarded: 0, softCapped: false };
  if (alreadyEarnedToday < DAILY_SOFT_CAP_COINS) {
    const room = DAILY_SOFT_CAP_COINS - alreadyEarnedToday;
    if (rawCoins <= room) {
      return { awarded: rawCoins, softCapped: false };
    }
    const overflow = rawCoins - room;
    return {
      awarded: room + Math.max(1, Math.round(overflow * 0.3)),
      softCapped: true,
    };
  }
  return {
    awarded: Math.max(1, Math.round(rawCoins * 0.3)),
    softCapped: true,
  };
}

export function computeWalletBalanceFromLedger(transactions: WalletTransaction[], starterBalance = 120): number {
  return transactions.reduce((sum, tx) => {
    if (tx.type === 'earn' || tx.type === 'refund') return sum + tx.amount;
    if (tx.type === 'spend') return sum - tx.amount;
    return sum;
  }, starterBalance);
}

export function canRefundPurchase(purchasedAtTs: number, nowTs = Date.now()): boolean {
  return nowTs - purchasedAtTs <= REFUND_WINDOW_MS;
}
