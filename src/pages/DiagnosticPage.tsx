import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flag,
  Handshake,
  Play,
  RotateCcw,
  Sparkles,
  Target,
} from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import type {
  AxisScore,
  CriticalPosition,
  DiagnosticSession,
  GameRecord,
  SpacedRepetitionCard,
} from '../types/models';
import { ChessBoard2D } from '../components/board/ChessBoard2D';
import { SkillRadar10 } from '../components/radar/SkillRadar10';
import { stockfishClient, tryApplyUci } from '../workers/stockfishClient';
import { analyzeCompletedGame, build10AxisRadar, type EcoEntry } from '../modules/diagnostic/MotifDetector';
import { audioVfx } from '../services/audioVfxService';
import { getMentorById } from '../data/characters';

const DIAGNOSTIC_SLOTS = [
  { slot: 0, label: 'Партия 1 · Блиц 5+0 · Белые', color: 'w' as const, baseSec: 300, incSec: 0 },
  { slot: 1, label: 'Партия 2 · Блиц 5+0 · Чёрные', color: 'b' as const, baseSec: 300, incSec: 0 },
  { slot: 2, label: 'Партия 3 · Рапид 15+10 · Белые', color: 'w' as const, baseSec: 900, incSec: 10 },
  { slot: 3, label: 'Партия 4 · Рапид 15+10 · Чёрные', color: 'b' as const, baseSec: 900, incSec: 10 },
];

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const DiagnosticPage: React.FC = () => {
  const { profile, grantRewards, pushToast, unlockAchievement, updateQuestProgress, openCurator } = useAppStore();
  const navigate = useNavigate();

  const [activeGame, setActiveGame] = useState<GameRecord | null>(null);
  const [fen, setFen] = useState('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [botThinking, setBotThinking] = useState(false);
  const [analyzingProgress, setAnalyzingProgress] = useState<number | null>(null);
  const [clocksMs, setClocksMs] = useState<{ w: number; b: number }>({ w: 300_000, b: 300_000 });
  const [selectedAxis, setSelectedAxis] = useState<AxisScore | null>(null);
  const [inspectPos, setInspectPos] = useState<CriticalPosition | null>(null);
  const [ecoList, setEcoList] = useState<EcoEntry[]>([]);
  const [drawPending, setDrawPending] = useState(false);
  const clocksHistoryRef = useRef<number[]>([]);
  const chessRef = useRef(new Chess());
  // Mirrors of state for async callbacks (timers, engine promises) to avoid stale closures
  const gameRef = useRef<GameRecord | null>(null);
  const clocksRef = useRef<{ w: number; b: number }>({ w: 300_000, b: 300_000 });
  const finishingRef = useRef(false);
  const botBusyRef = useRef(false);
  const restoredForProfileRef = useRef<string | null>(null);
  const drawDeclinedAtPlyRef = useRef<number>(-100);

  const setGame = (g: GameRecord | null) => {
    gameRef.current = g;
    setActiveGame(g);
  };
  const setClocks = (c: { w: number; b: number }) => {
    clocksRef.current = c;
    setClocksMs(c);
  };

  const session = useLiveQuery(
    () => (profile ? db.diagnostics.where('userId').equals(profile.id).reverse().first() : undefined),
    [profile?.id]
  );
  const prevCompletedSession = useLiveQuery(
    async () => {
      if (!profile) return undefined;
      const all = await db.diagnostics.where('userId').equals(profile.id).toArray();
      const completed = all.filter((d) => d.status === 'completed').sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
      return completed[1];
    },
    [profile?.id]
  );
  const extSnapshot = useLiveQuery(
    () => (profile ? db.externalSnapshots.where('userId').equals(profile.id).first() : undefined),
    [profile?.id]
  );
  const diagGames = useLiveQuery(
    () =>
      profile
        ? db.games
            .where('userId')
            .equals(profile.id)
            .filter((g) => g.kind === 'diagnostic')
            .toArray()
        : [],
    [profile?.id]
  );

  // Load ECO openings JSON
  useEffect(() => {
    const base = import.meta.env.BASE_URL || '/';
    fetch(`${base}data/eco-openings.json`)
      .then((r) => r.json())
      .then(setEcoList)
      .catch(() => {});
  }, []);

  // Auto-restore an in-progress diagnostic game after a tab reload (once per profile).
  useEffect(() => {
    if (!profile || restoredForProfileRef.current === profile.id) return;
    restoredForProfileRef.current = profile.id;
    db.games
      .where('userId')
      .equals(profile.id)
      .filter((g) => g.kind === 'diagnostic' && g.status === 'in_progress')
      .first()
      .then((unfinished) => {
        if (!unfinished || gameRef.current) return;
        const c = new Chess();
        try {
          if (unfinished.pgn) c.loadPgn(unfinished.pgn);
          else c.load(unfinished.fen);
        } catch {
          try {
            c.load(unfinished.fen);
          } catch {
            return;
          }
        }
        chessRef.current = c;
        finishingRef.current = false;
        const hist = c.history({ verbose: true });
        const last = hist[hist.length - 1];
        setLastMove(last ? { from: last.from, to: last.to } : null);
        setGame(unfinished);
        setFen(c.fen());
        setClocks(unfinished.clocksMs);
      })
      .catch(() => {});
  }, [profile?.id]);

  const soundFor = () => ({
    pack: profile?.settings.soundPack ?? 'lichess-standard',
    vol: profile?.settings.soundVolume ?? 0.7,
  });

  const gameResultFromBoard = (): { result: '1-0' | '0-1' | '1/2-1/2'; termination: string } | null => {
    const c = chessRef.current;
    if (!c.isGameOver()) return null;
    if (c.isCheckmate()) return { result: c.turn() === 'w' ? '0-1' : '1-0', termination: 'Мат' };
    if (c.isStalemate()) return { result: '1/2-1/2', termination: 'Пат' };
    if (c.isThreefoldRepetition()) return { result: '1/2-1/2', termination: 'Троекратное повторение' };
    if (c.isInsufficientMaterial()) return { result: '1/2-1/2', termination: 'Недостаточно материала' };
    return { result: '1/2-1/2', termination: 'Ничья (правило 50 ходов)' };
  };

  // Clock ticker every 250ms while game is running
  useEffect(() => {
    if (!activeGame || activeGame.status !== 'in_progress') return;
    let lastTick = Date.now();
    const id = setInterval(() => {
      if (finishingRef.current) return;
      const now = Date.now();
      const dt = now - lastTick;
      lastTick = now;
      const turn = chessRef.current.turn();
      const nextVal = Math.max(0, clocksRef.current[turn] - dt);
      setClocks({ ...clocksRef.current, [turn]: nextVal });
      if (nextVal <= 0) {
        void finishActiveGame(turn === 'w' ? '0-1' : '1-0', 'Время вышло');
      }
    }, 250);
    return () => clearInterval(id);
  }, [activeGame?.id, activeGame?.status]);

  const ensureSession = async (): Promise<DiagnosticSession> => {
    if (session && session.status !== 'completed') return session;
    const newSess: DiagnosticSession = {
      id: `diag-${Date.now()}`,
      userId: profile!.id,
      status: 'in_progress',
      currentSlot: 0,
      botRatingElo: profile!.startRating || 1545,
      gameIds: [],
      axes: [],
      topStrengths: [],
      topWeaknesses: [],
      painPositions: [],
      recommendedStepOrder: 6,
      skippedStepOrders: [1, 2, 3, 4],
      firstMissions: [],
      createdAt: Date.now(),
    };
    await db.diagnostics.put(newSess);
    return newSess;
  };

  const triggerBotTurn = async () => {
    const game = gameRef.current;
    if (!game || game.status !== 'in_progress' || finishingRef.current || botBusyRef.current) return;
    const c = chessRef.current;
    if (c.isGameOver()) return;
    const botColor = game.playerColor === 'w' ? 'b' : 'w';
    if (c.turn() !== botColor) return;

    botBusyRef.current = true;
    setBotThinking(true);
    const fenAtStart = c.fen();
    try {
      let res = { uci: '', evalWhiteCp: 0 };
      try {
        res = await stockfishClient.getBotMove(fenAtStart, {
          elo: game.botElo,
          style: 'balanced',
          movetimeMs: game.timeControl.baseSec <= 300 ? 520 : 820,
        });
      } catch {
        // engine failure: fall back below
      }
      // The game may have been finished/replaced while the engine was thinking
      if (gameRef.current?.id !== game.id || finishingRef.current || chessRef.current.fen() !== fenAtStart) return;

      let mv = tryApplyUci(chessRef.current, res.uci);
      if (!mv) {
        // Never leave the game stuck on the bot's turn
        const legal = chessRef.current.moves({ verbose: true });
        if (legal.length === 0) return;
        const pick = legal[Math.floor(Math.random() * legal.length)];
        mv = tryApplyUci(chessRef.current, `${pick.from}${pick.to}${pick.promotion ?? ''}`);
      }
      if (!mv) return;

      const prevClocks = clocksRef.current;
      const nextClocks = {
        ...prevClocks,
        [botColor]: prevClocks[botColor] + game.timeControl.incSec * 1000,
      };
      clocksHistoryRef.current.push(nextClocks[botColor]);
      setClocks(nextClocks);
      setFen(chessRef.current.fen());
      setLastMove({ from: mv.from, to: mv.to });

      const { pack, vol } = soundFor();
      audioVfx.playMoveResult(pack, vol, mv, chessRef.current);

      const updatedGame: GameRecord = {
        ...game,
        pgn: chessRef.current.pgn(),
        fen: chessRef.current.fen(),
        clocksMs: nextClocks,
        lastMoveTs: Date.now(),
      };
      setGame(updatedGame);
      await db.games.put(updatedGame);

      const over = gameResultFromBoard();
      if (over) await finishActiveGame(over.result, over.termination);
    } finally {
      botBusyRef.current = false;
      setBotThinking(false);
    }
  };

  // Watchdog: whenever it is the bot's turn in a live game and nobody is thinking, make it move.
  // Covers restored games (tab reload on the bot's turn) and any engine hiccup.
  useEffect(() => {
    if (!activeGame || activeGame.status !== 'in_progress' || botThinking) return;
    const botColor = activeGame.playerColor === 'w' ? 'b' : 'w';
    if (chessRef.current.turn() !== botColor || chessRef.current.isGameOver()) return;
    const t = setTimeout(() => {
      void triggerBotTurn();
    }, 200);
    return () => clearTimeout(t);
  }, [activeGame?.id, activeGame?.status, fen, botThinking]);

  const startDiagnosticSlot = async (slotIndex: number, isMiniRetake = false) => {
    if (!profile) return;
    const sess = await ensureSession();
    const spec = DIAGNOSTIC_SLOTS[slotIndex];
    const c = new Chess();
    chessRef.current = c;
    clocksHistoryRef.current = [];
    finishingRef.current = false;
    drawDeclinedAtPlyRef.current = -100;

    const initialClocks = { w: spec.baseSec * 1000, b: spec.baseSec * 1000 };
    const newGame: GameRecord = {
      id: `dgame-${Date.now()}-${slotIndex}`,
      userId: profile.id,
      kind: 'diagnostic',
      botId: 'diagnostic-bot',
      botElo: sess.botRatingElo,
      playerColor: spec.color,
      timeControl: { label: spec.baseSec === 300 ? '5+0' : '15+10', baseSec: spec.baseSec, incSec: spec.incSec },
      pgn: '',
      fen: c.fen(),
      clocksMs: initialClocks,
      lastMoveTs: Date.now(),
      status: 'in_progress',
      diagnosticSlot: isMiniRetake ? slotIndex : spec.slot,
      ts: Date.now(),
    };

    await db.games.put(newGame);
    setFen(c.fen());
    setLastMove(null);
    setClocks(initialClocks);
    setGame(newGame);
    // If the bot has White, the watchdog effect makes its first move.
  };

  const finishActiveGame = async (result: '1-0' | '0-1' | '1/2-1/2', termination: string) => {
    const game = gameRef.current;
    if (!game || !profile || game.status === 'completed' || finishingRef.current) return;
    finishingRef.current = true;
    const completedBase: GameRecord = {
      ...game,
      pgn: chessRef.current.pgn(),
      fen: chessRef.current.fen(),
      clocksMs: clocksRef.current,
      status: 'completed',
      result,
      termination,
    };
    // Persist "completed" first so a reload can never resurrect the finished game
    await db.games.put(completedBase);
    setGame(null);
    setAnalyzingProgress(5);

    const playerWon =
      (completedBase.playerColor === 'w' && result === '1-0') ||
      (completedBase.playerColor === 'b' && result === '0-1');
    const playerLost =
      (completedBase.playerColor === 'w' && result === '0-1') ||
      (completedBase.playerColor === 'b' && result === '1-0');
    const { pack, vol } = soundFor();
    audioVfx.playGameEnd(pack, vol, playerWon ? 'win' : playerLost ? 'loss' : 'draw');
    pushToast({
      title: playerWon ? 'Победа!' : playerLost ? 'Поражение' : 'Ничья',
      subtitle: `${termination} · ${result}. Stockfish анализирует партию…`,
      kind: playerWon ? 'reward' : 'info',
    });

    try {
      const analysis = await analyzeCompletedGame({
        pgn: completedBase.pgn || chessRef.current.pgn(),
        playerColor: completedBase.playerColor,
        clocksHistoryMs: clocksHistoryRef.current,
        ecoList,
        depth: 12,
        onProgress: (p) => setAnalyzingProgress(p),
      });

      const analyzedGame: GameRecord = { ...completedBase, analysis };
      await db.games.put(analyzedGame);

      // Save pain positions directly into SRS "Работа над ошибками"
      for (const crit of analysis.criticalPositions.slice(0, 3)) {
        if (crit.bestMoveUci) {
          const srsCard: SpacedRepetitionCard = {
            id: `srs-diag-${analyzedGame.id}-${crit.ply}`,
            userId: profile.id,
            puzzleId: `diag-${analyzedGame.id}-${crit.ply}`,
            fen: crit.fenBefore,
            moves: [crit.bestMoveUci], // single player response card
            themes: crit.motifs.length ? crit.motifs : ['defensiveMove'],
            rating: profile.startRating + profile.settings.lichessOffset,
            origin: 'diagnostic',
            note: `Партия диагностики (ход ${Math.ceil(crit.ply / 2)}): вместо ${crit.moveSan} сильнее ${crit.bestMoveSan}`,
            intervalIndex: 0,
            nextReviewAt: Date.now(),
            lapses: 1,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          await db.srsCards.put(srsCard);
        }
      }

      // Update DiagnosticSession
      const sess = await ensureSession();
      const nextBotElo = playerWon
        ? Math.min(2200, sess.botRatingElo + 75)
        : playerLost
          ? Math.max(1100, sess.botRatingElo - 70)
          : sess.botRatingElo;

      const updatedGameIds = Array.from(new Set([...sess.gameIds, analyzedGame.id]));
      const allSessionGames = await db.games.where('id').anyOf(updatedGameIds).toArray();

      const radarData = build10AxisRadar(allSessionGames, extSnapshot ?? null, profile.startRating);
      const nextSlot = Math.min(4, (completedBase.diagnosticSlot ?? sess.currentSlot) + 1);
      const isCompleted = updatedGameIds.length >= 4 || nextSlot >= 4;

      const updatedSession: DiagnosticSession = {
        ...sess,
        status: isCompleted ? 'completed' : 'in_progress',
        currentSlot: nextSlot,
        botRatingElo: nextBotElo,
        gameIds: updatedGameIds,
        ...radarData,
        completedAt: isCompleted ? Date.now() : undefined,
      };
      await db.diagnostics.put(updatedSession);

      await grantRewards({
        coins: isCompleted ? 90 : 35,
        xp: isCompleted ? 140 : 55,
        reason: isCompleted ? 'Завершение полной Диагностики (4 партии)' : `Партия диагностики #${updatedGameIds.length}`,
        sourceRef: analyzedGame.id,
      });
      await updateQuestProgress('games_played', 1);
      await unlockAchievement('ach-diag-1');
      if (isCompleted) {
        await unlockAchievement('ach-diag-full');
        pushToast({
          title: 'Рентген 100% готов!',
          subtitle: `Рекомендована Ступень ${radarData.recommendedStepOrder}. Ступени 1–${radarData.recommendedStepOrder - 1} отмечены как освоенные.`,
          kind: 'achievement',
        });
      }
    } catch (err) {
      pushToast({
        title: 'Не удалось проанализировать партию',
        subtitle: err instanceof Error ? err.message : 'Партия сохранена, анализ можно повторить позже.',
        kind: 'error',
      });
    } finally {
      setAnalyzingProgress(null);
    }
  };

  const handlePlayerMove = (from: string, to: string, promo?: 'q' | 'r' | 'b' | 'n') => {
    const game = gameRef.current;
    if (!game || finishingRef.current || botBusyRef.current || chessRef.current.turn() !== game.playerColor) return false;
    const mv = tryApplyUci(chessRef.current, `${from}${to}${promo ?? ''}`);
    if (!mv) return false;
    const prev = clocksRef.current;
    const nextClocks = {
      ...prev,
      [game.playerColor]: prev[game.playerColor] + game.timeControl.incSec * 1000,
    };
    clocksHistoryRef.current.push(nextClocks[game.playerColor]);
    setClocks(nextClocks);
    setFen(chessRef.current.fen());
    setLastMove({ from: mv.from, to: mv.to });

    const { pack, vol } = soundFor();
    audioVfx.playMoveResult(pack, vol, mv, chessRef.current);

    const updated: GameRecord = {
      ...game,
      pgn: chessRef.current.pgn(),
      fen: chessRef.current.fen(),
      clocksMs: nextClocks,
      lastMoveTs: Date.now(),
    };
    setGame(updated);
    void db.games.put(updated);

    const over = gameResultFromBoard();
    if (over) void finishActiveGame(over.result, over.termination);
    // Otherwise the watchdog effect triggers the bot reply.
    return true;
  };

  const MIN_PLIES_FOR_DRAW = 20;

  const handleOfferDraw = async () => {
    const game = gameRef.current;
    if (!game || drawPending || finishingRef.current) return;
    const ply = chessRef.current.history().length;
    if (ply < MIN_PLIES_FOR_DRAW) {
      pushToast({
        title: 'Слишком рано для ничьей',
        subtitle: `Сыграй хотя бы ${MIN_PLIES_FOR_DRAW / 2} ходов — иначе диагностика ничего не измерит.`,
        kind: 'info',
      });
      return;
    }
    if (ply - drawDeclinedAtPlyRef.current < 6) {
      pushToast({ title: 'Бот уже отказался', subtitle: 'Новое предложение — не раньше чем через 3 хода.', kind: 'info' });
      return;
    }
    setDrawPending(true);
    const fenAtOffer = chessRef.current.fen();
    try {
      const ev = await stockfishClient.evaluatePosition(fenAtOffer, { depth: 10, movetimeMs: 400, multiPv: 1 });
      if (gameRef.current?.id !== game.id || finishingRef.current) return;
      const botAdvantage = game.playerColor === 'w' ? -ev.scoreCpWhite : ev.scoreCpWhite;
      if (botAdvantage <= 45 && ev.mateInWhite === undefined) {
        await finishActiveGame('1/2-1/2', 'Ничья по соглашению (бот принял)');
      } else {
        drawDeclinedAtPlyRef.current = chessRef.current.history().length;
        pushToast({ title: 'Бот отклонил ничью', subtitle: 'Позиция бота объективно лучше — борись!', kind: 'info' });
      }
    } catch {
      pushToast({ title: 'Бот не ответил на предложение', subtitle: 'Продолжай партию.', kind: 'info' });
    } finally {
      setDrawPending(false);
    }
  };

  const startRetakeSession = async (miniOnly: boolean) => {
    if (!profile) return;
    const fresh: DiagnosticSession = {
      id: `diag-${Date.now()}`,
      userId: profile.id,
      status: 'in_progress',
      currentSlot: miniOnly ? 2 : 0,
      botRatingElo: profile.startRating || 1545,
      gameIds: [],
      axes: [],
      topStrengths: [],
      topWeaknesses: [],
      painPositions: [],
      recommendedStepOrder: 6,
      skippedStepOrders: [1, 2, 3, 4],
      firstMissions: [],
      createdAt: Date.now(),
    };
    await db.diagnostics.put(fresh);
    await unlockAchievement('ach-diag-retake');
    await startDiagnosticSlot(miniOnly ? 2 : 0);
  };

  const completedDiagGames = useMemo(
    () => (diagGames ?? []).filter((g) => g.status === 'completed').sort((a, b) => b.ts - a.ts),
    [diagGames]
  );

  if (!profile) return null;

  const mentor = getMentorById(profile.activeMentorId);
  const completedCount = session?.gameIds?.length ?? 0;
  const scanPct = Math.min(100, completedCount * 25);

  // Active live diagnostic game UI
  if (activeGame) {
    const botColor = activeGame.playerColor === 'w' ? 'b' : 'w';
    const playerTurn = chessRef.current.turn() === activeGame.playerColor;
    const slotInfo = DIAGNOSTIC_SLOTS[activeGame.diagnosticSlot ?? 0];

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="cq-section-head">
          <div>
            <span className="cq-badge cq-badge-accent">Диагностика · {slotInfo?.label}</span>
            <h2 className="cq-title-md" style={{ marginTop: 6 }}>
              Stockfish Адаптивный ({activeGame.botElo} Elo)
            </h2>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="cq-btn cq-btn-sm" onClick={handleOfferDraw} disabled={drawPending}>
              <Handshake size={14} /> {drawPending ? 'Бот думает над ничьей…' : 'Предложить ничью'}
            </button>
            <button
              type="button"
              className="cq-btn cq-btn-sm cq-btn-danger"
              onClick={() => {
                if (window.confirm('Сдать партию?')) {
                  void finishActiveGame(activeGame.playerColor === 'w' ? '0-1' : '1-0', 'Сдача игрока');
                }
              }}
            >
              <Flag size={14} /> Сдаться
            </button>
          </div>
        </div>

        <div className="cq-board-workspace">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {/* Opponent Clock */}
            <div className="cq-card" style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 700 }}>
                Бот Диагностики ({activeGame.botElo}) {botThinking ? '· думает...' : ''}
              </span>
              <span
                className="mono"
                style={{
                  fontSize: '1.25rem',
                  fontWeight: 800,
                  color: clocksMs[botColor] < 30_000 ? 'var(--accent-danger)' : 'var(--text-primary)',
                }}
              >
                {formatClock(clocksMs[botColor])}
              </span>
            </div>

            <ChessBoard2D
              fen={fen}
              orientation={activeGame.playerColor}
              interactive={playerTurn && !botThinking && !drawPending}
              pieceSet={profile.settings.pieceSet}
              moveEffect={profile.settings.moveEffect}
              showCoordinates={profile.settings.showCoordinates}
              lastMove={lastMove}
              onMoveAttempt={handlePlayerMove}
            />

            {/* Player Clock */}
            <div
              className="cq-card"
              style={{
                padding: '10px 14px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderColor: clocksMs[activeGame.playerColor] < 30_000 ? 'var(--accent-danger)' : 'var(--accent-primary)',
              }}
            >
              <span style={{ fontWeight: 800 }}>
                {profile.displayName} ({activeGame.playerColor === 'w' ? 'Белые' : 'Чёрные'})
              </span>
              <span
                className="mono"
                style={{
                  fontSize: '1.3rem',
                  fontWeight: 800,
                  color: clocksMs[activeGame.playerColor] < 30_000 ? 'var(--accent-danger)' : 'var(--accent-primary)',
                }}
              >
                {formatClock(clocksMs[activeGame.playerColor])}
              </span>
            </div>
          </div>

          <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h3 className="cq-title-md">Режим честного сканирования</h3>
            <p className="cq-muted" style={{ fontSize: '0.86rem' }}>
              В диагностике отключены подсказки и возврат ходов, чтобы радар точно измерил тактику, цейтнот и реализацию.
              Незавершённая партия автоматически сохраняется на каждом ходу.
            </p>
            <div className="cq-card" style={{ background: 'var(--bg-surface-2)', padding: 12 }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: 4 }}>Ходы партии (PGN)</div>
              <div className="mono" style={{ fontSize: '0.82rem', maxHeight: 220, overflowY: 'auto' }}>
                {chessRef.current.pgn() || 'Партия началась...'}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="cq-section-head">
        <div>
          <span className="cq-badge cq-badge-accent">Сканер слабых мест · Stockfish 19</span>
          <h1 className="cq-title-xl" style={{ marginTop: 6 }}>
            Диагностика и Профиль навыков
          </h1>
        </div>
        {session?.status === 'completed' && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="cq-btn cq-btn-sm" onClick={() => startRetakeSession(true)}>
              <RotateCcw size={14} /> Мини-пересдача (2 партии)
            </button>
            <button type="button" className="cq-btn cq-btn-sm cq-btn-primary" onClick={() => startRetakeSession(false)}>
              <RotateCcw size={14} /> Полная пересдача (4 партии)
            </button>
          </div>
        )}
      </div>

      {/* Analyzing progress bar */}
      {analyzingProgress !== null && (
        <div className="cq-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>{mentor.name} изучает твою партию в Stockfish 19...</strong>
            <span className="mono">{analyzingProgress}%</span>
          </div>
          <div className="cq-progress-track">
            <div className="cq-progress-fill" style={{ width: `${analyzingProgress}%` }} />
          </div>
        </div>
      )}

      {/* Scanner 4-slot stepper (25% -> 50% -> 75% -> 100%) */}
      <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 className="cq-title-md">Протокол 4 партий (5+0 и 15+10)</h3>
            <p className="cq-muted">Прогресс сканера: {scanPct}% · сила бота адаптируется после каждой партии.</p>
          </div>
          <span className="cq-badge cq-badge-gold mono">Готовность радара: {scanPct}%</span>
        </div>

        <div className="cq-progress-track">
          <div className="cq-progress-fill" style={{ width: `${scanPct}%` }} />
        </div>

        <div className="cq-grid-4" style={{ marginTop: 4 }}>
          {DIAGNOSTIC_SLOTS.map((slot) => {
            const doneGame = completedDiagGames.find((g) => g.diagnosticSlot === slot.slot);
            const isNext = !doneGame && (session?.currentSlot ?? 0) === slot.slot;
            return (
              <div
                key={slot.slot}
                className="cq-card"
                style={{
                  padding: 14,
                  background: isNext ? 'var(--bg-surface-2)' : 'var(--bg-surface-1)',
                  borderColor: doneGame ? 'var(--accent-emerald)' : isNext ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                    {slot.baseSec === 300 ? 'Блиц 5+0' : 'Рапид 15+10'} · {slot.color === 'w' ? 'Белые' : 'Чёрные'}
                  </div>
                  <div style={{ fontWeight: 800, fontSize: '0.94rem', marginTop: 2 }}>
                    {doneGame ? `Сыграно (${doneGame.result})` : `Партия #${slot.slot + 1}`}
                  </div>
                  {doneGame?.analysis && (
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                      ACPL: <span className="mono">{doneGame.analysis.acplOverall}</span> · Зевков: {doneGame.analysis.blunders}
                    </div>
                  )}
                </div>

                {doneGame ? (
                  <span className="cq-badge cq-badge-accent">
                    <CheckCircle2 size={13} /> Проанализирована
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`cq-btn cq-btn-sm ${isNext ? 'cq-btn-primary' : ''}`}
                    onClick={() => startDiagnosticSlot(slot.slot)}
                  >
                    <Play size={13} /> {isNext ? 'Играть сейчас' : 'Запустить'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* WOW Radar Reveal & Insights (shows after >= 1 game OR completed) */}
      {session && session.axes.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="cq-grid-2">
            <div className="cq-card-elevated" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                <h3 className="cq-title-md">10-осевой радар навыков</h3>
                <span className="cq-badge cq-badge-accent">Кликай по осям!</span>
              </div>
              <SkillRadar10
                axes={session.axes}
                previousAxes={prevCompletedSession?.axes}
                selectedAxis={selectedAxis?.axis}
                onSelectAxis={(ax) => {
                  setSelectedAxis(ax);
                  if (ax.samplePositions[0]) setInspectPos(ax.samplePositions[0]);
                }}
                animateReveal={session.status === 'completed'}
                size={360}
              />
              {selectedAxis && (
                <div className="cq-card" style={{ width: '100%', background: 'var(--bg-surface-2)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}>
                    <span>{selectedAxis.labelRu}</span>
                    <span className="mono" style={{ color: 'var(--accent-gold)' }}>
                      {selectedAxis.score}/100 (~{selectedAxis.ratingEq} Elo)
                    </span>
                  </div>
                  <p className="cq-muted" style={{ fontSize: '0.84rem', marginTop: 4 }}>{selectedAxis.summaryRu}</p>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="cq-card">
                <h3 className="cq-title-md" style={{ color: 'var(--accent-emerald)', marginBottom: 8 }}>
                  Топ-3 сильные стороны
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {session.topStrengths.map((s) => (
                    <div key={s.axis} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem' }}>
                      <span>✦ {s.labelRu}</span>
                      <span className="mono" style={{ fontWeight: 800, color: 'var(--accent-emerald)' }}>
                        {s.score}/100 ({s.ratingEq})
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="cq-card">
                <h3 className="cq-title-md" style={{ color: 'var(--accent-danger)', marginBottom: 8 }}>
                  Топ-3 зоны роста
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {session.topWeaknesses.map((w) => (
                    <div key={w.axis} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem' }}>
                      <span>▲ {w.labelRu}</span>
                      <span className="mono" style={{ fontWeight: 800, color: 'var(--accent-danger)' }}>
                        {w.score}/100 ({w.ratingEq})
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="cq-card" style={{ background: 'var(--bg-surface-2)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 800, marginBottom: 6 }}>
                  <Sparkles size={16} color="var(--accent-gold)" />
                  Персональный маршрут (без скуки!)
                </div>
                <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', marginBottom: 8 }}>
                  {session.externalComparisonSummary}
                </p>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                  <span className="cq-badge cq-badge-accent">
                    Рекомендуемый старт: Ступень {session.recommendedStepOrder}
                  </span>
                  <span className="cq-badge">
                    Пропущены как освоенные: Ступени {session.skippedStepOrders.join(', ')}
                  </span>
                </div>
                <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                  {session.firstMissions.map((m) => (
                    <li key={m} style={{ marginBottom: 3 }}>{m}</li>
                  ))}
                </ul>
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button type="button" className="cq-btn cq-btn-sm cq-btn-primary" onClick={() => navigate('/lessons')}>
                    Перейти к Ступени {session.recommendedStepOrder}
                  </button>
                  <button type="button" className="cq-btn cq-btn-sm" onClick={() => navigate('/puzzles')}>
                    <Target size={14} /> Исправлять слабые темы
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Pain Positions converted into Personal Tasks */}
          {session.painPositions.length > 0 && (
            <div className="cq-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                <div>
                  <h3 className="cq-title-md">Болевые позиции из твоих партий</h3>
                  <p className="cq-muted">Все критические ошибки автоматически добавлены в «Задачи → Работа над ошибками».</p>
                </div>
              </div>
              <div className="cq-board-workspace">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {session.painPositions.slice(0, 8).map((pos, i) => (
                    <button
                      key={`${pos.ply}-${i}`}
                      type="button"
                      className="cq-btn"
                      style={{
                        justifyContent: 'space-between',
                        textAlign: 'left',
                        borderColor: inspectPos === pos ? 'var(--accent-primary)' : undefined,
                      }}
                      onClick={() => setInspectPos(pos)}
                    >
                      <span>
                        <AlertTriangle size={14} color="var(--accent-danger)" style={{ verticalAlign: '-2px', marginRight: 6 }} />
                        Ход {Math.ceil(pos.ply / 2)}: сыграно <strong className="mono">{pos.moveSan}</strong> (сильнее{' '}
                        <strong className="mono" style={{ color: 'var(--accent-emerald)' }}>{pos.bestMoveSan}</strong>)
                      </span>
                      <span className="cq-badge cq-badge-danger mono">-{(pos.cpLoss / 100).toFixed(1)}</span>
                    </button>
                  ))}
                </div>

                <div>
                  {inspectPos ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <ChessBoard2D
                        fen={inspectPos.fenBefore}
                        orientation={inspectPos.fenBefore.split(' ')[1] === 'b' ? 'b' : 'w'}
                        interactive={false}
                        pieceSet={profile.settings.pieceSet}
                        arrows={
                          inspectPos.bestMoveUci.length >= 4
                            ? [
                                {
                                  from: inspectPos.bestMoveUci.slice(0, 2),
                                  to: inspectPos.bestMoveUci.slice(2, 4),
                                  color: '#14d9c4',
                                },
                              ]
                            : []
                        }
                      />
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span className="cq-muted">
                          Потеря {(inspectPos.cpLoss / 100).toFixed(2)} пешки · фаза: {inspectPos.phase}
                        </span>
                        <button
                          type="button"
                          className="cq-btn cq-btn-sm cq-btn-primary"
                          onClick={() => openCurator(inspectPos.fenBefore, `Болевая позиция: ход ${inspectPos.moveSan}`)}
                        >
                          Разобрать с куратором
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="cq-muted">Выбери любую позицию слева, чтобы увидеть лучший ход на доске.</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
