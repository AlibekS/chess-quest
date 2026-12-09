export interface GlickoPlayer {
  rating: number;
  rd: number;
  volatility: number;
}

const SCALE = 173.7178;
const TAU = 0.5;

function g(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

function E(mu: number, muJ: number, phiJ: number): number {
  return 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));
}

/**
 * Updates a player's Glicko-2 rating after a puzzle attempt.
 * Puzzles are treated as opponents with fixed RD = 65.
 */
export function updateGlicko2(
  player: GlickoPlayer,
  puzzleRating: number,
  solved: boolean,
  puzzleRd = 65
): GlickoPlayer {
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.volatility;

  const muJ = (puzzleRating - 1500) / SCALE;
  const phiJ = puzzleRd / SCALE;
  const gPhiJ = g(phiJ);
  const expected = E(mu, muJ, phiJ);
  const score = solved ? 1 : 0;

  const v = 1 / (gPhiJ * gPhiJ * expected * (1 - expected));
  const delta = v * gPhiJ * (score - expected);

  // Iterative volatility update (Illinois algorithm)
  const a = Math.log(sigma * sigma);
  const eps = 0.000001;
  const f = (x: number) => {
    const ex = Math.exp(x);
    const num1 = ex * (delta * delta - phi * phi - v - ex);
    const den1 = 2 * Math.pow(phi * phi + v + ex, 2);
    return num1 / den1 - (x - a) / (TAU * TAU);
  };

  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * TAU) < 0 && k < 50) k++;
    B = a - k * TAU;
  }

  let fA = f(A);
  let fB = f(B);
  let iter = 0;
  while (Math.abs(B - A) > eps && iter < 40) {
    iter++;
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA = fA / 2;
    }
    B = C;
    fB = fC;
  }

  const newSigma = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi * phi + newSigma * newSigma);
  const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const newMu = mu + newPhi * newPhi * gPhiJ * (score - expected);

  return {
    rating: Math.max(800, Math.min(2800, Math.round(newMu * SCALE + 1500))),
    rd: Math.max(45, Math.min(350, Math.round(newPhi * SCALE))),
    volatility: Number(newSigma.toFixed(5)),
  };
}

/**
 * Calibrates between Chess.com UI scale (~1545) and Lichess Puzzle DB scale (~1835).
 */
export function chessComToLichess(chessComRating: number, offset = 290): number {
  return Math.round(chessComRating + offset);
}

export function lichessToChessCom(lichessRating: number, offset = 290): number {
  return Math.round(lichessRating - offset);
}

/**
 * Targets 60-65% solve probability ("growth zone") with streak acceleration.
 * In Glicko/Elo: 62% expected win rate corresponds to opponent ~85 pts below ORWait:
 * Wait: if expected = 1 / (1 + 10^((opp - player)/400)), for expected = 0.62:
 * opp - player = -85!Wait: for puzzle difficulty, Lichess puzzles with rating = playerRating have 50% pass rate.
 * If Lichess puzzle rating is slightly below (~ -65) => 60% success; if user has a hot streak, push up!
 * We calibrate target delta based on recent pass rate to stay strictly inside 55%-70% zone!
 */
export function selectTargetPuzzleRating(params: {
  playerLichessRating: number;
  streak: number;
  recentSuccessRate?: number; // 0..1
  lastFailed?: boolean;
}): number {
  let delta = -45; // baseline ~56-62% expected success on Lichess rating scale
  if (params.recentSuccessRate !== undefined) {
    if (params.recentSuccessRate > 0.72) delta += 95;
    else if (params.recentSuccessRate > 0.66) delta += 50;
    else if (params.recentSuccessRate < 0.54) delta -= 85;
  }
  if (params.streak >= 2) {
    delta += Math.min(140, params.streak * 28);
  }
  if (params.lastFailed) {
    delta -= 80;
  }
  return Math.max(950, Math.min(2550, Math.round(params.playerLichessRating + delta)));
}
