import { Chess } from 'chess.js';
import type {
  AxisScore,
  CriticalPosition,
  ExternalRatingSnapshot,
  GameAnalysis,
  GameRecord,
  SkillAxisId,
} from '../../types/models';
import { stockfishClient } from '../../workers/stockfishClient';

export interface EcoEntry {
  eco: string;
  nameRu: string;
  nameEn: string;
  moves: string;
}

export function classifyPhase(fen: string, ply: number): 'opening' | 'middlegame' | 'endgame' {
  if (ply <= 18) {
    // Check if queens are still on and material is high
    const chess = new Chess(fen);
    let nonKingPieces = 0;
    for (const row of chess.board()) {
      for (const sq of row) {
        if (sq && sq.type !== 'k' && sq.type !== 'p') nonKingPieces++;
      }
    }
    if (nonKingPieces >= 10) return 'opening';
  }
  const chess = new Chess(fen);
  let majorMinorScore = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      if (sq.type === 'q') majorMinorScore += 9;
      else if (sq.type === 'r') majorMinorScore += 5;
      else if (sq.type === 'b' || sq.type === 'n') majorMinorScore += 3;
    }
  }
  if (majorMinorScore <= 26) return 'endgame';
  return 'middlegame';
}

export function detectTacticalMotifs(fenBefore: string, bestMoveUci: string, cpLoss: number): string[] {
  const motifs: string[] = [];
  if (!bestMoveUci || bestMoveUci.length < 4) return motifs;

  try {
    const chess = new Chess(fenBefore);
    const from = bestMoveUci.slice(0, 2);
    const to = bestMoveUci.slice(2, 4);
    const promotion = bestMoveUci[4];
    const mv = chess.move({ from, to, promotion });
    if (!mv) return motifs;

    if (chess.isCheckmate()) {
      motifs.push('backRankMate');
    } else if (chess.inCheck()) {
      motifs.push('discoveredAttack');
    }

    if (mv.captured) {
      motifs.push('hangingPiece');
    }

    // Check if moved piece now attacks >= 2 valuable enemy pieces (fork heuristic)
    const ourColor = mv.color;
    const enemyColor = ourColor === 'w' ? 'b' : 'w';
    const nextTurnChess = new Chess(chess.fen());
    // Flip turn to count our own attacks from destination square
    const parts = nextTurnChess.fen().split(' ');
    parts[1] = ourColor;
    parts[3] = '-';
    const probe = new Chess(parts.join(' '));
    const attacks = probe.moves({ square: to as never, verbose: true });
    let attackedValuable = 0;
    for (const a of attacks) {
      if (a.captured && (a.captured === 'q' || a.captured === 'r' || a.captured === 'b' || a.captured === 'n')) {
        attackedValuable++;
      }
    }
    if (attackedValuable >= 2 || (mv.piece === 'n' && chess.inCheck() && attackedValuable >= 1)) {
      motifs.push('fork');
    }

    if (mv.piece === 'b' || mv.piece === 'r' || mv.piece === 'q') {
      if (attacks.length >= 1 && !mv.captured && cpLoss >= 180) {
        motifs.push('pin');
      }
    }

    if (cpLoss >= 250 && motifs.length === 0) {
      motifs.push('defensiveMove');
    }
  } catch {
    // ignore malformed UCI
  }

  return Array.from(new Set(motifs));
}

export function matchOpeningFromEco(
  uciMoves: string[],
  ecoList: EcoEntry[]
): { eco: string; name: string; exitPly: number } {
  let best: EcoEntry | null = null;
  let bestLen = 0;
  const joined = uciMoves.join(' ');
  for (const e of ecoList) {
    if (joined.startsWith(e.moves) && e.moves.length > bestLen) {
      best = e;
      bestLen = e.moves.length;
    }
  }
  if (!best) {
    return { eco: 'A00', name: 'Нестандартное начало', exitPly: Math.min(uciMoves.length, 4) };
  }
  return {
    eco: best.eco,
    name: `${best.eco} · ${best.nameRu}`,
    exitPly: best.moves.split(' ').length,
  };
}

export async function analyzeCompletedGame(params: {
  pgn: string;
  playerColor: 'w' | 'b';
  clocksHistoryMs?: number[];
  ecoList?: EcoEntry[];
  depth?: number;
  onProgress?: (pct: number) => void;
}): Promise<GameAnalysis> {
  const chess = new Chess();
  chess.loadPgn(params.pgn);
  const history = chess.history({ verbose: true });

  const replay = new Chess();
  const uciMoves = history.map((m) => `${m.from}${m.to}${m.promotion || ''}`);
  const openingMatch = matchOpeningFromEco(uciMoves, params.ecoList ?? []);

  const evalSeries: number[] = [20];
  const criticalPositions: CriticalPosition[] = [];
  const missedMotifs: Record<string, number> = {};

  const phaseCpLosses = { opening: [] as number[], middlegame: [] as number[], endgame: [] as number[] };
  const timeTroubleLosses: number[] = [];
  let inaccuracies = 0;
  let mistakes = 0;
  let blunders = 0;
  let deepCalcMissed = 0;
  let conversionOpportunities = 0;
  let conversionsWon = 0;

  const evalDepth = params.depth ?? 12;
  const totalPlies = history.length;

  // Sample evaluation step: evaluate every player ply (up to 45 plies for fast responsiveness)
  const evalCache = new Map<string, { bestMove: string; cpWhite: number; pvLen: number }>();

  const evalFenCached = async (fen: string) => {
    const existing = evalCache.get(fen);
    if (existing) return existing;
    const res = await stockfishClient.evaluatePosition(fen, { depth: evalDepth, movetimeMs: 420, multiPv: 2 });
    const entry = {
      bestMove: res.bestMove,
      cpWhite: res.scoreCpWhite,
      pvLen: res.lines[0]?.pv?.length ?? 1,
    };
    evalCache.set(fen, entry);
    return entry;
  };

  for (let idx = 0; idx < totalPlies; idx++) {
    const move = history[idx];
    const fenBefore = replay.fen();
    const phase = classifyPhase(fenBefore, idx + 1);
    const isPlayerMove = move.color === params.playerColor;

    let beforeEval = { bestMove: '', cpWhite: evalSeries[evalSeries.length - 1] ?? 0, pvLen: 1 };
    if (isPlayerMove) {
      beforeEval = await evalFenCached(fenBefore);
    }

    replay.move(move);
    const fenAfter = replay.fen();

    let afterCpWhite = beforeEval.cpWhite;
    if (isPlayerMove || idx === totalPlies - 1) {
      const afterEval = await evalFenCached(fenAfter);
      afterCpWhite = afterEval.cpWhite;
    }
    evalSeries.push(afterCpWhite);

    if (isPlayerMove) {
      const povBefore = params.playerColor === 'w' ? beforeEval.cpWhite : -beforeEval.cpWhite;
      const povAfter = params.playerColor === 'w' ? afterCpWhite : -afterCpWhite;
      const cpLoss = Math.max(0, povBefore - povAfter);
      const cappedLoss = Math.min(800, cpLoss);

      phaseCpLosses[phase].push(cappedLoss);
      const clockMs = params.clocksHistoryMs?.[idx];
      if (clockMs !== undefined && clockMs < 30_000) {
        timeTroubleLosses.push(cappedLoss);
      }

      if (povBefore >= 200) {
        conversionOpportunities++;
        if (povAfter >= 160) conversionsWon++;
      }

      const uciPlayed = `${move.from}${move.to}${move.promotion || ''}`;
      if (uciPlayed !== beforeEval.bestMove && cappedLoss >= 55) {
        let severity: 'inaccuracy' | 'mistake' | 'blunder' = 'inaccuracy';
        if (cappedLoss >= 250) {
          severity = 'blunder';
          blunders++;
        } else if (cappedLoss >= 110) {
          severity = 'mistake';
          mistakes++;
        } else {
          inaccuracies++;
        }

        if (beforeEval.pvLen >= 4 && cappedLoss >= 120) {
          deepCalcMissed++;
        }

        const motifs = detectTacticalMotifs(fenBefore, beforeEval.bestMove, cappedLoss);
        for (const mf of motifs) {
          missedMotifs[mf] = (missedMotifs[mf] ?? 0) + 1;
        }

        if (cappedLoss >= 95) {
          let bestMoveSan = beforeEval.bestMove;
          try {
            const c = new Chess(fenBefore);
            const bm = c.move({
              from: beforeEval.bestMove.slice(0, 2),
              to: beforeEval.bestMove.slice(2, 4),
              promotion: beforeEval.bestMove[4],
            });
            if (bm) bestMoveSan = bm.san;
          } catch {
            // ignore
          }
          criticalPositions.push({
            ply: idx + 1,
            moveSan: move.san,
            bestMoveUci: beforeEval.bestMove,
            bestMoveSan,
            fenBefore,
            evalBeforeCp: povBefore,
            evalAfterCp: povAfter,
            cpLoss: cappedLoss,
            severity,
            phase,
            motifs,
            clockRemainingMs: clockMs,
          });
        }
      }
    }

    params.onProgress?.(Math.min(99, Math.round(((idx + 1) / Math.max(1, totalPlies)) * 100)));
  }

  const avg = (arr: number[]) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 28);
  const allLosses = [...phaseCpLosses.opening, ...phaseCpLosses.middlegame, ...phaseCpLosses.endgame];

  params.onProgress?.(100);

  return {
    acplOverall: avg(allLosses),
    acplByPhase: {
      opening: avg(phaseCpLosses.opening),
      middlegame: avg(phaseCpLosses.middlegame),
      endgame: avg(phaseCpLosses.endgame),
    },
    inaccuracies,
    mistakes,
    blunders,
    deepCalcMissed,
    timeTroubleMoves: timeTroubleLosses.length,
    timeTroubleAcpl: avg(timeTroubleLosses),
    conversionOpportunities,
    conversionsWon,
    openingExitPly: openingMatch.exitPly,
    openingName: openingMatch.name,
    missedMotifs,
    evalSeries,
    criticalPositions: criticalPositions.sort((a, b) => b.cpLoss - a.cpLoss).slice(0, 12),
  };
}

function clampScore(val: number): number {
  return Math.max(18, Math.min(96, Math.round(val)));
}

export function build10AxisRadar(
  games: GameRecord[],
  externalSnapshot: ExternalRatingSnapshot | null,
  baseRating = 1545
): {
  axes: AxisScore[];
  topStrengths: AxisScore[];
  topWeaknesses: AxisScore[];
  painPositions: CriticalPosition[];
  recommendedStepOrder: number;
  skippedStepOrders: number[];
  firstMissions: string[];
  externalComparisonSummary: string;
} {
  const analyzed = games.filter((g) => Boolean(g.analysis));
  const analyses = analyzed.map((g) => g.analysis!);

  const avgField = (fn: (a: GameAnalysis) => number, fallback: number) =>
    analyses.length ? analyses.reduce((s, a) => s + fn(a), 0) / analyses.length : fallback;

  const openingAcpl = avgField((a) => a.acplByPhase.opening, 35);
  const midAcpl = avgField((a) => a.acplByPhase.middlegame, 45);
  const endAcpl = avgField((a) => a.acplByPhase.endgame, 42);
  const totalBlunders = analyses.reduce((s, a) => s + a.blunders, 0);
  const totalDeepMissed = analyses.reduce((s, a) => s + a.deepCalcMissed, 0);
  const convOpp = analyses.reduce((s, a) => s + a.conversionOpportunities, 0);
  const convWon = analyses.reduce((s, a) => s + a.conversionsWon, 0);
  const ttAcpl = avgField((a) => a.timeTroubleAcpl, 60);

  const allCrit = analyses
    .flatMap((a) => a.criticalPositions)
    .sort((a, b) => b.cpLoss - a.cpLoss);

  const tacticalCrit = allCrit.filter((c) => c.motifs.some((m) => m !== 'defensiveMove'));
  const endgameCrit = allCrit.filter((c) => c.phase === 'endgame');
  const openingCrit = allCrit.filter((c) => c.phase === 'opening');

  const whiteGames = analyzed.filter((g) => g.playerColor === 'w');
  const blackGames = analyzed.filter((g) => g.playerColor === 'b');
  const wAcpl = whiteGames.length
    ? whiteGames.reduce((s, g) => s + (g.analysis?.acplOverall ?? 40), 0) / whiteGames.length
    : 38;
  const bAcpl = blackGames.length
    ? blackGames.reduce((s, g) => s + (g.analysis?.acplOverall ?? 40), 0) / blackGames.length
    : 46;

  // External hint: blitz vs rapid gap for Atallum (Rapid 1545 vs Blitz 1385)
  const blitzGap = externalSnapshot
    ? Math.max(0, externalSnapshot.chessCom.rapid - externalSnapshot.chessCom.blitz)
    : 160;

  const makeAxis = (
    axis: SkillAxisId,
    labelRu: string,
    labelEn: string,
    score: number,
    samplePositions: CriticalPosition[],
    summaryRu: string
  ): AxisScore => {
    const s = clampScore(score);
    const ratingEq = Math.round(baseRating + (s - 62) * 11);
    return { axis, labelRu, labelEn, score: s, ratingEq, samplePositions: samplePositions.slice(0, 4), summaryRu };
  };

  const axes: AxisScore[] = [
    makeAxis(
      'tactics',
      'Тактическое зрение',
      'Tactical Vision',
      84 - tacticalCrit.length * 4.5 + (externalSnapshot ? Math.min(10, (externalSnapshot.lichess.puzzle - 1700) / 25) : 5),
      tacticalCrit,
      'Способность видеть вилки, связки, двойные удары и вскрытые нападения в живой партии.'
    ),
    makeAxis(
      'calculation',
      'Глубина расчёта',
      'Calculation',
      78 - totalDeepMissed * 5 - midAcpl * 0.22,
      allCrit.filter((c) => c.cpLoss >= 120),
      'Точность расчёта вариантов на 3–5 ходов вперёд без опоры на интуицию.'
    ),
    makeAxis(
      'defense',
      'Защита и профилактика',
      'Defense',
      74 - allCrit.filter((c) => c.evalBeforeCp < -80).length * 6 - totalBlunders * 2,
      allCrit.filter((c) => c.evalBeforeCp < -80),
      'Умение замечать угрозы соперника заранее и находить контригру в худших позициях.'
    ),
    makeAxis(
      'conversion',
      'Реализация перевеса',
      'Conversion',
      convOpp > 0 ? 50 + (convWon / convOpp) * 42 - totalBlunders * 3 : 66 - totalBlunders * 4,
      allCrit.filter((c) => c.evalBeforeCp >= 180),
      'Доведение выигранных позиций (+2 и выше) до победы без зевков и потерь темпа.'
    ),
    makeAxis(
      'opening',
      'Дебютная точность',
      'Opening',
      82 - openingAcpl * 0.45 - openingCrit.length * 4,
      openingCrit,
      'Уверенность в первых 10–12 ходах, контроль центра и выход из теории без провалов.'
    ),
    makeAxis(
      'endgame',
      'Техника эндшпиля',
      'Endgame',
      80 - endAcpl * 0.42 - endgameCrit.length * 4,
      endgameCrit,
      'Активность короля, ладейные и пешечные окончания (Лусена, Филидор, оппозиция).'
    ),
    makeAxis(
      'positional',
      'Позиционная игра',
      'Positional Play',
      76 - midAcpl * 0.35,
      allCrit.filter((c) => c.phase === 'middlegame' && c.motifs.length === 0),
      'Выбор стратегического плана в тихих позициях, форпосты и размены.'
    ),
    makeAxis(
      'timeManagement',
      'Тайм-менеджмент',
      'Time Management',
      76 - ttAcpl * 0.25 - blitzGap * 0.08,
      allCrit.filter((c) => (c.clockRemainingMs ?? 999999) < 35_000),
      'Распределение времени на часах и качество ходов в цейтноте (менее 30 секунд).'
    ),
    makeAxis(
      'stability',
      'Стабильность (без зевков)',
      'Blunder Resistance',
      84 - totalBlunders * 7.5 - analyses.reduce((s, a) => s + a.mistakes, 0) * 2.5,
      allCrit.filter((c) => c.severity === 'blunder'),
      'Минимизация одноходовых зевков и грубых просчётов по ходу всей партии.'
    ),
    makeAxis(
      'colorBalance',
      'Баланс Б / Ч',
      'Color Balance',
      82 - Math.abs(wAcpl - bAcpl) * 0.9 - (bAcpl > wAcpl ? 4 : 0),
      blackGames.flatMap((g) => g.analysis?.criticalPositions ?? []),
      'Уверенность как в атаке белыми, так и при защите и перехвате инициативы чёрными.'
    ),
  ];

  const sorted = [...axes].sort((a, b) => a.score - b.score);
  const topWeaknesses = sorted.slice(0, 3);
  const topStrengths = [...sorted].reverse().slice(0, 3);

  // Determine starting step: since Atallum is ~1545 Chess.com / 1835 Puzzles, avoid boring steps 1-4!
  const avgScore = axes.reduce((s, a) => s + a.score, 0) / axes.length;
  let recommendedStepOrder = 6; // Strategy I (1500-1650)
  if (topWeaknesses[0]?.axis === 'endgame') recommendedStepOrder = 5;
  else if (topWeaknesses[0]?.axis === 'defense') recommendedStepOrder = 7;
  else if (avgScore >= 76) recommendedStepOrder = 8;

  const skippedStepOrders = Array.from({ length: Math.max(0, recommendedStepOrder - 1) }, (_, i) => i + 1);

  const firstMissions = [
    `Исправить ось «${topWeaknesses[0]?.labelRu ?? 'Тайм-менеджмент'}»: решить 15 задач с фильтрацией матов в 1–2 хода`,
    `Сыграть 3 раунда в «Цейтнот-Арене 30с», чтобы закрыть разрыв между тактикой (${externalSnapshot?.lichess.puzzle ?? 1835}) и блицем (${externalSnapshot?.chessCom.blitz ?? 1385})`,
    `Пройти первый урок Ступени ${recommendedStepOrder} или сдать Экзамен на пропуск любой знакомой ступени`,
  ];

  const externalComparisonSummary = externalSnapshot
    ? `Сверка с профилем ${externalSnapshot.chessCom.username}: тактическая база на Lichess (${externalSnapshot.lichess.puzzle}) и пик Blitz (${externalSnapshot.chessCom.blitzBest}) показывают потолок игры на 1800+, но текущий Rapid (${externalSnapshot.chessCom.rapid}) и Blitz (${externalSnapshot.chessCom.blitz}) проседают на зевках под давлением времени и в тихих позициях. Главный фокус: профилактика, стратегия Ступени ${recommendedStepOrder} и цейтнот-тренажёр.`
    : 'Профиль сформирован по 4 партиям диагностики.';

  return {
    axes,
    topStrengths,
    topWeaknesses,
    painPositions: allCrit.slice(0, 10),
    recommendedStepOrder,
    skippedStepOrders,
    firstMissions,
    externalComparisonSummary,
  };
}
