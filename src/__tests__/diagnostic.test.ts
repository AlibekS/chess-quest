import { describe, expect, it } from 'vitest';
import {
  build10AxisRadar,
  classifyPhase,
  detectTacticalMotifs,
  matchOpeningFromEco,
} from '../modules/diagnostic/MotifDetector';
import { ATALLUM_DEFAULT_SNAPSHOT } from '../services/externalChessApi';
import type { GameRecord } from '../types/models';

describe('Diagnostic Analyzer & 10-Axis Radar', () => {
  it('classifies game phases and matches ECO openings accurately', () => {
    expect(classifyPhase('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', 1)).toBe('opening');
    expect(classifyPhase('4k3/8/8/4R3/8/8/4r3/4K3 w - - 0 1', 35)).toBe('endgame');

    const eco = matchOpeningFromEco(
      ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5'],
      [{ eco: 'C50', nameRu: 'Итальянская партия', nameEn: 'Italian Game', moves: 'e2e4 e7e5 g1f3 b8c6 f1c4' }]
    );
    expect(eco.eco).toBe('C50');
    expect(eco.exitPly).toBe(5);
  });

  it('detects tactical motifs like fork / hanging piece', () => {
    // Knight on e4 can jump to f6? Wait: c3 -> d5 forks queen & bishop? Let's test Knight c3 -> d5 capturing hanging queen or check
    const motifs = detectTacticalMotifs('4k3/8/8/3q4/8/2N5/8/4K3 w - - 0 1', 'c3d5', 900);
    expect(motifs).toContain('hangingPiece');
  });

  it('builds complete 10-axis radar and skips easy beginner steps for Atallum 1545', () => {
    const sampleGame: GameRecord = {
      id: 'g1',
      userId: 'profile-atallum',
      kind: 'diagnostic',
      botId: 'bot',
      botElo: 1545,
      playerColor: 'w',
      timeControl: { label: '5+0', baseSec: 300, incSec: 0 },
      pgn: '',
      fen: '',
      clocksMs: { w: 120000, b: 140000 },
      lastMoveTs: Date.now(),
      status: 'completed',
      result: '1-0',
      analysis: {
        acplOverall: 42,
        acplByPhase: { opening: 25, middlegame: 48, endgame: 50 },
        inaccuracies: 3,
        mistakes: 1,
        blunders: 1,
        deepCalcMissed: 1,
        timeTroubleMoves: 4,
        timeTroubleAcpl: 85,
        conversionOpportunities: 2,
        conversionsWon: 1,
        openingExitPly: 6,
        openingName: 'C50 Итальянская партия',
        missedMotifs: { fork: 1 },
        evalSeries: [20, 45, 110, 240],
        criticalPositions: [],
      },
      ts: Date.now(),
    };

    const radar = build10AxisRadar([sampleGame], ATALLUM_DEFAULT_SNAPSHOT, 1545);
    expect(radar.axes).toHaveLength(10);
    expect(radar.topStrengths).toHaveLength(3);
    expect(radar.topWeaknesses).toHaveLength(3);
    expect(radar.recommendedStepOrder).toBeGreaterThanOrEqual(5);
    expect(radar.skippedStepOrders).toContain(1);
    expect(radar.skippedStepOrders).toContain(4);
  });
});
