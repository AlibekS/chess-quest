import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRight,
  Brain,
  EyeOff,
  Flame,
  HelpCircle,
  Layers,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Timer,
  Undo2,
  Zap,
} from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import type { Puzzle, PuzzleAttempt, PuzzleMode, SpacedRepetitionCard } from '../types/models';
import { puzzleRepo, THEME_GROUPS, type PuzzleManifest } from '../modules/puzzles/PuzzleRepository';
import {
  chessComToLichess,
  lichessToChessCom,
  selectTargetPuzzleRating,
  updateGlicko2,
} from '../modules/puzzles/glicko2';
import { computePuzzleCoins, computePuzzleXp } from '../modules/economy/EconomyEngine';
import { ChessBoard2D } from '../components/board/ChessBoard2D';
import { judgePuzzleMove, type PuzzleVerdict } from '../modules/puzzles/puzzleJudge';
import { stockfishClient, tryApplyUci } from '../workers/stockfishClient';
import { audioVfx } from '../services/audioVfxService';
import { getMentorById } from '../data/characters';

const MODE_LABELS: { id: PuzzleMode; label: string; desc: string }[] = [
  { id: 'auto', label: 'Авто (Адаптивный)', desc: 'Glicko-2 зона роста 60–65% под твой Elo' },
  { id: 'themes', label: 'По темам', desc: 'Выбор конкретных тактик и эндшпилей' },
  { id: 'deep_calc', label: 'Расчёт на глубину', desc: 'Вся серия 4–6 полуходов в уме без движения фигур' },
  { id: 'storm', label: 'Шторм (3 мин)', desc: 'Сложность растёт, ошибка -10с' },
  { id: 'survival', label: 'Выживание (3 жизни)', desc: 'До трёх ошибок — растёт сложность' },
  { id: 'blindfold', label: 'Слепая доска', desc: 'Фигуры растворяются через 5 секунд' },
  { id: 'srs_mistakes', label: 'Работа над ошибками', desc: 'Повторение своих ошибок 1/3/7/21 дн.' },
  { id: 'daily', label: 'Задача дня', desc: 'Особая задача дня с бонусом Знаний' },
];

export const PuzzlesPage: React.FC = () => {
  const {
    profile,
    grantRewards,
    pushToast,
    incrementAchievementProgress,
    unlockAchievement,
    updateQuestProgress,
    openCurator,
  } = useAppStore();

  const [mode, setMode] = useState<PuzzleMode>('auto');
  const [manifest, setManifest] = useState<PuzzleManifest | null>(() => puzzleRepo.getManifestSync());
  const [selectedThemes, setSelectedThemes] = useState<string[]>([]);
  const [minDepthHalfMoves, setMinDepthHalfMoves] = useState(4);
  const [playerColorFilter, setPlayerColorFilter] = useState<'any' | 'w' | 'b'>('any');

  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const puzzleRef = useRef<Puzzle | null>(null);
  puzzleRef.current = puzzle;
  const [nextPreloaded, setNextPreloaded] = useState<Puzzle | null>(null);
  const [fen, setFen] = useState('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  const [orientation, setOrientation] = useState<'w' | 'b'>('w');
  const [moveCursor, setMoveCursor] = useState(1); // moves[0] is opponent's opening move!
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [puzzleStatus, setPuzzleStatus] = useState<'solving' | 'solved' | 'failed'>('solving');
  const [hintsUsed, setHintsUsed] = useState(0);
  const [hintText, setHintText] = useState<string | null>(null);
  const [hintSquare, setHintSquare] = useState<string | null>(null);
  const [ratingDelta, setRatingDelta] = useState<number | null>(null);
  const [sessionStreak, setSessionStreak] = useState(0);
  const [stormSeconds, setStormSeconds] = useState(180);
  const [stormActive, setStormActive] = useState(false);
  const [stormScore, setStormScore] = useState(0);
  const [survivalLives, setSurvivalLives] = useState(3);
  const [survivalScore, setSurvivalScore] = useState(0);
  const [blindfoldHidden, setBlindfoldHidden] = useState(false);
  const [deepLineInput, setDeepLineInput] = useState<string[]>([]);
  const [deepPickFrom, setDeepPickFrom] = useState<string | null>(null);

  const puzzleStartRef = useRef<number>(Date.now());
  const chessRef = useRef(new Chess());
  const failedThisPuzzleRef = useRef(false);
  // Blocks a second move while Stockfish verifies an alternative solution
  const verifyingRef = useRef(false);

  const overallRating = useLiveQuery(
    () => (profile ? db.skillRatings.get(`${profile.id}:overall`) : undefined),
    [profile?.id]
  );
  const recentAttempts = useLiveQuery(
    () => (profile ? db.puzzleAttempts.where('userId').equals(profile.id).reverse().limit(40).toArray() : []),
    [profile?.id]
  );
  const dueSrsCards = useLiveQuery(
    () =>
      profile
        ? db.srsCards
            .where('userId')
            .equals(profile.id)
            .filter((c) => c.nextReviewAt <= Date.now() + 86400_000)
            .toArray()
        : [],
    [profile?.id]
  );

  // Compute recent success rate + 30-day deduplication set
  const recentSuccessRate = useMemo(() => {
    if (!recentAttempts || recentAttempts.length < 5) return 0.62;
    const wins = recentAttempts.slice(0, 20).filter((a) => a.solved).length;
    return wins / Math.min(20, recentAttempts.length);
  }, [recentAttempts]);

  const excludeIds = useMemo(() => {
    const cutoff = Date.now() - 30 * 86400_000;
    return new Set(
      (recentAttempts ?? []).filter((a) => a.solved && a.ts >= cutoff).map((a) => a.puzzleId)
    );
  }, [recentAttempts]);

  const loadPuzzleIntoBoard = useCallback((p: Puzzle, currentMode: PuzzleMode) => {
    const c = new Chess(p.fen);
    let introMove: { from: string; to: string } | null = null;
    if (p.moves[0]) {
      const m = c.move({
        from: p.moves[0].slice(0, 2),
        to: p.moves[0].slice(2, 4),
        promotion: p.moves[0][4],
      });
      if (m) introMove = { from: m.from, to: m.to };
    }
    chessRef.current = c;
    setPuzzle(p);
    setFen(c.fen());
    setOrientation(c.turn());
    setMoveCursor(1);
    setLastMove(introMove);
    setPuzzleStatus('solving');
    setHintsUsed(0);
    setHintText(null);
    setHintSquare(null);
    setRatingDelta(null);
    setDeepLineInput([]);
    setDeepPickFrom(null);
    failedThisPuzzleRef.current = false;
    puzzleStartRef.current = Date.now();

    if (currentMode === 'blindfold') {
      setBlindfoldHidden(false);
    } else {
      setBlindfoldHidden(false);
    }
  }, []);

  // Blindfold fade timer
  useEffect(() => {
    if (mode !== 'blindfold' || puzzleStatus !== 'solving' || !puzzle) return;
    setBlindfoldHidden(false);
    const id = setTimeout(() => setBlindfoldHidden(true), 5000);
    return () => clearTimeout(id);
  }, [mode, puzzle?.id, puzzleStatus]);

  // Storm countdown timer
  useEffect(() => {
    if (mode !== 'storm' || !stormActive) return;
    const id = setInterval(() => {
      setStormSeconds((s) => {
        if (s <= 1) {
          setStormActive(false);
          pushToast({
            title: `Шторм завершён! Счёт: ${stormScore}`,
            subtitle: 'Запускай новый забег в любое время!',
            kind: 'reward',
          });
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [mode, stormActive, stormScore, pushToast]);

  const fetchCandidate = useCallback(
    async (targetMode: PuzzleMode, themesOverride?: string[]): Promise<Puzzle> => {
      if (targetMode === 'daily') {
        return puzzleRepo.getDailyPuzzle();
      }
      if (targetMode === 'srs_mistakes' && dueSrsCards && dueSrsCards.length > 0) {
        const card = dueSrsCards[0];
        return {
          id: card.puzzleId,
          fen: card.fen,
          moves: card.origin === 'diagnostic' ? ['', ...card.moves] : card.moves,
          rating: card.rating,
          themes: card.themes,
          source: 'diagnostic',
          hint: card.note,
        };
      }
      const baseRating = overallRating?.rating ?? 1835;
      let target = selectTargetPuzzleRating({
        playerLichessRating: baseRating,
        streak: sessionStreak,
        recentSuccessRate,
        lastFailed: failedThisPuzzleRef.current,
      });
      if (targetMode === 'storm') target = 1450 + stormScore * 45;
      if (targetMode === 'survival') target = 1500 + survivalScore * 40;
      if (targetMode === 'deep_calc') target = Math.max(1750, baseRating);

      const hideEasy =
        (profile?.settings.hideEasyMatesAbove1000 ?? true) &&
        lichessToChessCom(baseRating, profile?.settings.lichessOffset ?? 290) >= 1000;

      return puzzleRepo.getNextPuzzle({
        targetLichessRating: target,
        themes: themesOverride ?? (targetMode === 'themes' || targetMode === 'auto' ? selectedThemes : undefined),
        excludeIds,
        hideEasyMates: targetMode === 'storm' ? false : hideEasy,
        minDepthHalfMoves: targetMode === 'deep_calc' ? 6 : targetMode === 'themes' ? minDepthHalfMoves : undefined,
        playerColor: targetMode === 'themes' ? playerColorFilter : 'any',
      });
    },
    [
      dueSrsCards,
      overallRating?.rating,
      sessionStreak,
      recentSuccessRate,
      stormScore,
      survivalScore,
      profile?.settings.hideEasyMatesAbove1000,
      profile?.settings.lichessOffset,
      selectedThemes,
      excludeIds,
      minDepthHalfMoves,
      playerColorFilter,
    ]
  );

  const loadNextPuzzle = useCallback(
    async (targetMode = mode, themesOverride?: string[]) => {
      if (nextPreloaded && targetMode === mode && !themesOverride) {
        loadPuzzleIntoBoard(nextPreloaded, targetMode);
        setNextPreloaded(null);
        fetchCandidate(targetMode).then(setNextPreloaded).catch(() => {});
        return;
      }
      const p = await fetchCandidate(targetMode, themesOverride);
      loadPuzzleIntoBoard(p, targetMode);
      fetchCandidate(targetMode, themesOverride).then(setNextPreloaded).catch(() => {});
    },
    [mode, nextPreloaded, fetchCandidate, loadPuzzleIntoBoard]
  );

  // Initial load
  useEffect(() => {
    puzzleRepo.init().then((man) => {
      setManifest(man);
      loadNextPuzzle('auto');
    });
  }, []);

  const recordOutcome = async (solved: boolean) => {
    if (!profile || !puzzle) return;
    const offset = profile.settings.lichessOffset ?? 290;
    const prevPlayer = overallRating ?? {
      id: `${profile.id}:overall`,
      userId: profile.id,
      skillId: 'overall',
      rating: chessComToLichess(profile.startRating, offset),
      rd: 130,
      volatility: 0.06,
      attempts: 0,
      successes: 0,
      updatedAt: Date.now(),
    };

    const isRatedMode = mode === 'auto' || mode === 'themes' || mode === 'deep_calc' || mode === 'blindfold';
    const nextGlicko = isRatedMode
      ? updateGlicko2(prevPlayer, puzzle.rating, solved)
      : prevPlayer;

    if (isRatedMode) {
      await db.skillRatings.put({
        ...prevPlayer,
        ...nextGlicko,
        attempts: prevPlayer.attempts + 1,
        successes: prevPlayer.successes + (solved ? 1 : 0),
        updatedAt: Date.now(),
      });
      setRatingDelta(nextGlicko.rating - prevPlayer.rating);
    }

    const attempt: PuzzleAttempt = {
      id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: profile.id,
      puzzleId: puzzle.id,
      mode,
      solved,
      hintsUsed,
      timeMs: Date.now() - puzzleStartRef.current,
      ratingBefore: prevPlayer.rating,
      ratingAfter: nextGlicko.rating,
      themes: puzzle.themes,
      ts: Date.now(),
    };
    await db.puzzleAttempts.put(attempt);

    // Update SRS card if wrong or if in SRS mode
    if (!solved && !puzzle.id.startsWith('diag-')) {
      const card: SpacedRepetitionCard = {
        id: `srs-${profile.id}-${puzzle.id}`,
        userId: profile.id,
        puzzleId: puzzle.id,
        fen: puzzle.fen,
        moves: puzzle.moves,
        themes: puzzle.themes,
        rating: puzzle.rating,
        origin: 'puzzle_fail',
        intervalIndex: 0,
        nextReviewAt: Date.now() + 86400_000,
        lapses: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await db.srsCards.put(card);
    } else if (solved && mode === 'srs_mistakes') {
      const existing = await db.srsCards.where('puzzleId').equals(puzzle.id).first();
      if (existing) {
        const intervals = [1, 3, 7, 21];
        const nextIdx = Math.min(3, existing.intervalIndex + 1);
        await db.srsCards.put({
          ...existing,
          intervalIndex: nextIdx,
          nextReviewAt: Date.now() + intervals[nextIdx] * 86400_000,
          updatedAt: Date.now(),
        });
        await incrementAchievementProgress('ach-srs-15', 1);
      }
    }

    if (solved) {
      const nextStreak = sessionStreak + 1;
      setSessionStreak(nextStreak);
      const mult = mode === 'deep_calc' ? 1.8 : mode === 'blindfold' ? 1.6 : mode === 'daily' ? 2.5 : 1;
      const xp = computePuzzleXp({
        puzzleChessComEq: lichessToChessCom(puzzle.rating, offset),
        playerChessComRating: lichessToChessCom(prevPlayer.rating, offset),
        streak: nextStreak,
        hintsUsed,
        modeMultiplier: mult,
      });
      const coins = computePuzzleCoins({
        puzzleChessComEq: lichessToChessCom(puzzle.rating, offset),
        playerChessComRating: lichessToChessCom(prevPlayer.rating, offset),
        hintsUsed,
        modeMultiplier: mult,
      });
      await grantRewards({ xp, coins, reason: `Задача ${puzzle.id} (${mode})`, sourceRef: puzzle.id });
      await updateQuestProgress('puzzles_solved', 1);
      await incrementAchievementProgress('ach-p-1', 1);
      await incrementAchievementProgress('ach-p-10', 1);
      await incrementAchievementProgress('ach-p-50', 1);
      await incrementAchievementProgress('ach-p-150', 1);
      await incrementAchievementProgress('ach-p-500', 1);
      if (nextStreak >= 10) await unlockAchievement('ach-streak-10');
      if (puzzle.themes.includes('fork')) {
        await incrementAchievementProgress('ach-fork-25', 1);
        await incrementAchievementProgress('ach-fork-100', 1);
      }
      if (puzzle.themes.includes('pin')) {
        await incrementAchievementProgress('ach-pin-25', 1);
        await incrementAchievementProgress('ach-pin-100', 1);
      }
      if (puzzle.themes.includes('smotheredMate')) await unlockAchievement('ach-secret-smothered');
      if (new Date().getHours() < 5) await unlockAchievement('ach-secret-night');
      if (mode === 'deep_calc') await incrementAchievementProgress('ach-deep-10', 1);
      if (mode === 'blindfold') await incrementAchievementProgress('ach-blind-5', 1);
      if (nextGlicko.rating >= 1900) await unlockAchievement('ach-elo-1900');
      if (nextGlicko.rating >= 2100) await unlockAchievement('ach-elo-2100');
    } else {
      setSessionStreak(0);
    }
  };

  const handleBoardMove = async (from: string, to: string, promo?: 'q' | 'r' | 'b' | 'n') => {
    if (!puzzle || puzzleStatus !== 'solving') return false;

    // Deep calculation mode collects moves without playing them on the board until submitted!
    if (mode === 'deep_calc') {
      const uci = `${from}${to}${promo || ''}`;
      setDeepLineInput((prev) => [...prev, uci]);
      return true;
    }

    const expected = puzzle.moves[moveCursor];
    if (!expected || verifyingRef.current) return false;

    const testChess = new Chess(chessRef.current.fen());
    let playedMv;
    try {
      playedMv = testChess.move({ from, to, promotion: promo });
    } catch {
      return false;
    }
    if (!playedMv) return false;

    const playedUci = `${playedMv.from}${playedMv.to}${playedMv.promotion || ''}`;
    const pack = profile?.settings.soundPack ?? 'lichess-standard';
    const vol = profile?.settings.soundVolume ?? 0.7;

    const puzzleAtMove = puzzle;
    let verdict: PuzzleVerdict = playedUci === expected ? 'correct' : testChess.isCheckmate() ? 'mate' : 'wrong';
    if (verdict === 'wrong') {
      // A different move may be just as good (another mate, a transposition, the same winning score)
      verifyingRef.current = true;
      try {
        verdict = await judgePuzzleMove(chessRef.current.fen(), playedUci, expected);
      } finally {
        verifyingRef.current = false;
      }
    }
    const isCorrect = verdict !== 'wrong';
    // After a mate or an engine-approved alternative the stored line no longer applies: the puzzle is solved here
    const endsHere = verdict === 'mate' || verdict === 'equivalent';
    // The puzzle may have changed (timer, skip) while Stockfish was thinking
    if (puzzleRef.current !== puzzleAtMove) return false;

    if (isCorrect) {
      chessRef.current = testChess;
      setFen(testChess.fen());
      setLastMove({ from: playedMv.from, to: playedMv.to });
      audioVfx.playMoveResult(pack, vol, playedMv, testChess);

      const nextIdx = moveCursor + 1;
      if (nextIdx >= puzzle.moves.length || endsHere) {
        // Puzzle Solved!
        setPuzzleStatus('solved');
        if (verdict === 'equivalent') setHintText('Засчитано: движок оценивает твой ход не хуже авторского решения.');
        setBlindfoldHidden(false);
        audioVfx.playSuccess(pack, vol);
        await recordOutcome(!failedThisPuzzleRef.current);

        if (mode === 'storm' && stormActive) {
          const ns = stormScore + 1;
          setStormScore(ns);
          if (ns >= 12) unlockAchievement('ach-storm-12');
          if (ns >= 20) unlockAchievement('ach-storm-20');
          setTimeout(() => loadNextPuzzle('storm'), 320);
        } else if (mode === 'survival') {
          setSurvivalScore((s) => s + 1);
          setTimeout(() => loadNextPuzzle('survival'), 350);
        }
      } else {
        // Play opponent auto-reply moves[nextIdx]
        setMoveCursor(nextIdx + 1);
        setTimeout(() => {
          const reply = puzzle.moves[nextIdx];
          if (!reply || puzzleRef.current !== puzzleAtMove) return;
          const m = tryApplyUci(chessRef.current, reply);
          if (m) {
            setFen(chessRef.current.fen());
            setLastMove({ from: m.from, to: m.to });
            audioVfx.playMoveResult(pack, vol, m, chessRef.current);
          }
        }, 260);
      }
      return true;
    } else {
      failedThisPuzzleRef.current = true;
      audioVfx.playError(pack, vol);
      audioVfx.triggerHaptic(profile?.settings.hapticsEnabled ?? true, [30, 30, 30]);
      if (mode === 'storm' && stormActive) {
        setStormSeconds((s) => Math.max(0, s - 10));
        loadNextPuzzle('storm');
      } else if (mode === 'survival') {
        const nextLives = survivalLives - 1;
        setSurvivalLives(nextLives);
        if (nextLives <= 0) {
          setPuzzleStatus('failed');
          pushToast({ title: `Выживание окончено! Итог: ${survivalScore}`, kind: 'info' });
        } else {
          loadNextPuzzle('survival');
        }
      } else {
        setPuzzleStatus('failed');
        await recordOutcome(false);
      }
      return false;
    }
  };

  const handleSubmitDeepCalc = async () => {
    if (!puzzle || deepLineInput.length === 0) return;
    // Compare player moves (moves[1], moves[3]...) OR full line against expected solution
    const expectedPlayerMoves = puzzle.moves.filter((_, idx) => idx >= 1 && idx % 2 === 1);
    const fullExpected = puzzle.moves.slice(1);
    const matched =
      deepLineInput.every((m, idx) => m === expectedPlayerMoves[idx]) &&
      deepLineInput.length === expectedPlayerMoves.length ||
      (deepLineInput.every((m, idx) => m === fullExpected[idx]) && deepLineInput.length === fullExpected.length);

    if (matched) {
      setPuzzleStatus('solved');
      audioVfx.playSuccess(profile?.settings.soundPack ?? 'lichess-standard', profile?.settings.soundVolume ?? 0.7);
      await recordOutcome(true);
    } else {
      setPuzzleStatus('failed');
      audioVfx.playError(profile?.settings.soundPack ?? 'lichess-standard', profile?.settings.soundVolume ?? 0.7);
      await recordOutcome(false);
    }
  };

  const triggerHint = () => {
    if (!puzzle) return;
    const expected = puzzle.moves[moveCursor];
    const nextTier = hintsUsed + 1;
    setHintsUsed(nextTier);
    if (nextTier === 1) {
      const themeNames = puzzle.themes.map((t) => puzzleRepo.getThemeLabelRu(t)).slice(0, 3).join(', ');
      setHintText(`Подсказка 1 (Тема): ${themeNames}`);
    } else if (nextTier === 2 && expected) {
      setHintSquare(expected.slice(0, 2));
      setHintText(`Подсказка 2 (Фигура): посмотри на клетку ${expected.slice(0, 2)}.`);
    } else if (expected) {
      setHintSquare(expected.slice(0, 2));
      setHintText(`Подсказка 3 (Ход): играй ${expected.slice(0, 2)} → ${expected.slice(2, 4)}.`);
    }
  };

  // Keyboard shortcuts: Space = next, H = hint, Z = retry/undo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space' && puzzleStatus !== 'solving') {
        e.preventDefault();
        loadNextPuzzle();
      } else if (e.key.toLowerCase() === 'h' && puzzleStatus === 'solving') {
        triggerHint();
      } else if (e.key.toLowerCase() === 'z' && puzzle && puzzleStatus === 'failed') {
        loadPuzzleIntoBoard(puzzle, mode);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [puzzleStatus, puzzle, mode, loadNextPuzzle, loadPuzzleIntoBoard]);

  if (!profile) return null;

  const offset = profile.settings.lichessOffset ?? 290;
  const userLichessRating = overallRating?.rating ?? chessComToLichess(profile.startRating, offset);
  const userChessComRating = lichessToChessCom(userLichessRating, offset);
  const puzzleChessComEq = puzzle ? lichessToChessCom(puzzle.rating, offset) : 1545;
  const mentor = getMentorById(profile.activeMentorId);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header & Ratings */}
      <div className="cq-section-head">
        <div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="cq-badge cq-badge-accent">Доступно всегда · Без лимитов и энергии</span>
            {manifest && <span className="cq-badge mono">{manifest.totalPuzzles.toLocaleString('ru-RU')} задач CC0</span>}
          </div>
          <h1 className="cq-title-xl" style={{ marginTop: 6 }}>
            Арена Задач
          </h1>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div
            className="cq-card"
            style={{ padding: '8px 14px', display: 'flex', alignItems: 'center', gap: 10 }}
            title={`Шкала Lichess Puzzles: ${userLichessRating}`}
          >
            <div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Твой рейтинг (Chess.com)</div>
              <div className="mono" style={{ fontWeight: 800, fontSize: '1.15rem', color: 'var(--accent-primary)' }}>
                {userChessComRating}
                {ratingDelta !== null && (
                  <span
                    style={{
                      marginLeft: 6,
                      fontSize: '0.82rem',
                      color: ratingDelta >= 0 ? 'var(--accent-emerald)' : 'var(--accent-danger)',
                    }}
                  >
                    {ratingDelta >= 0 ? `+${ratingDelta}` : ratingDelta}
                  </span>
                )}
              </div>
            </div>
            <span className="cq-badge mono">Lichess ~{userLichessRating}</span>
          </div>

          <div className="cq-card" style={{ padding: '8px 14px' }}>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Серия</div>
            <div className="mono" style={{ fontWeight: 800, fontSize: '1.15rem', color: 'var(--accent-gold)' }}>
              <Flame size={15} style={{ verticalAlign: '-2px' }} /> {sessionStreak}
            </div>
          </div>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="cq-tabs" role="tablist">
        {MODE_LABELS.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`cq-tab ${mode === m.id ? 'active' : ''}`}
            onClick={() => {
              setMode(m.id);
              if (m.id === 'storm') {
                setStormSeconds(180);
                setStormScore(0);
                setStormActive(true);
              } else {
                setStormActive(false);
              }
              if (m.id === 'survival') {
                setSurvivalLives(3);
                setSurvivalScore(0);
              }
              loadNextPuzzle(m.id);
            }}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Presets & Theme Picker */}
      {(mode === 'auto' || mode === 'themes') && (
        <div className="cq-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-secondary)' }}>Пресеты:</span>
            <button
              type="button"
              className="cq-btn cq-btn-sm"
              onClick={() => {
                setSelectedThemes([]);
                loadNextPuzzle(mode, []);
              }}
            >
              Все темы
            </button>
            <button
              type="button"
              className="cq-btn cq-btn-sm"
              onClick={() => {
                const weak = ['defensiveMove', 'quietMove', 'intermezzo', 'pin'];
                setSelectedThemes(weak);
                loadNextPuzzle(mode, weak);
              }}
            >
              Мои слабые места
            </button>
            <button
              type="button"
              className="cq-btn cq-btn-sm"
              onClick={() => {
                const calc = ['long', 'veryLong', 'sacrifice'];
                setSelectedThemes(calc);
                loadNextPuzzle(mode, calc);
              }}
            >
              Только расчёт (3+ хода)
            </button>
            <button
              type="button"
              className="cq-btn cq-btn-sm"
              onClick={() => {
                const end = ['rookEndgame', 'pawnEndgame', 'endgame', 'zugzwang'];
                setSelectedThemes(end);
                loadNextPuzzle(mode, end);
              }}
            >
              Эндшпиль
            </button>

            {mode === 'themes' && (
              <>
                <select
                  className="cq-select"
                  style={{ width: 'auto', padding: '5px 10px', fontSize: '0.8rem' }}
                  value={minDepthHalfMoves}
                  onChange={(e) => setMinDepthHalfMoves(Number(e.target.value))}
                >
                  <option value={2}>Любая глубина</option>
                  <option value={4}>От 2 ходов</option>
                  <option value={6}>От 3 ходов</option>
                  <option value={8}>От 4 ходов</option>
                </select>
                <select
                  className="cq-select"
                  style={{ width: 'auto', padding: '5px 10px', fontSize: '0.8rem' }}
                  value={playerColorFilter}
                  onChange={(e) => setPlayerColorFilter(e.target.value as 'any' | 'w' | 'b')}
                >
                  <option value="any">Любой цвет</option>
                  <option value="w">Только белыми</option>
                  <option value="b">Только чёрными</option>
                </select>
              </>
            )}
          </div>

          {mode === 'themes' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {THEME_GROUPS.map((grp) => (
                <div key={grp.id} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--text-muted)', minWidth: 85 }}>
                    {grp.title}:
                  </span>
                  {grp.themes.map((t) => {
                    const active = selectedThemes.includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        className={`cq-btn cq-btn-sm ${active ? 'cq-btn-primary' : ''}`}
                        style={{ minHeight: 28, padding: '3px 9px', fontSize: '0.75rem' }}
                        onClick={() => {
                          const next = active
                            ? selectedThemes.filter((x) => x !== t)
                            : [...selectedThemes, t];
                          setSelectedThemes(next);
                        }}
                      >
                        {puzzleRepo.getThemeLabelRu(t)}
                      </button>
                    );
                  })}
                </div>
              ))}
              <div>
                <button type="button" className="cq-btn cq-btn-sm cq-btn-primary" onClick={() => loadNextPuzzle('themes')}>
                  Применить фильтр тем
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Board Workspace */}
      <div className="cq-board-workspace">
        <div>
          <ChessBoard2D
            fen={fen}
            orientation={orientation}
            movableColor={mode === 'deep_calc' ? undefined : orientation}
            interactive={puzzleStatus === 'solving'}
            pieceSet={profile.settings.pieceSet}
            moveEffect={profile.settings.moveEffect}
            showCoordinates={profile.settings.showCoordinates}
            lastMove={lastMove}
            blindfoldHidden={blindfoldHidden}
            highlightSquare={hintSquare}
            onMoveAttempt={handleBoardMove}
          />
        </div>

        {/* Side Control Panel */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Mode Specific HUD */}
          {mode === 'storm' && (
            <div className="cq-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Шторм тактики</div>
                <div className="mono" style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--accent-gold)' }}>
                  Решено: {stormScore}
                </div>
              </div>
              <div className="mono" style={{ fontSize: '1.5rem', fontWeight: 800, color: stormSeconds < 30 ? 'var(--accent-danger)' : 'var(--accent-primary)' }}>
                <Timer size={18} style={{ verticalAlign: '-3px' }} /> {Math.floor(stormSeconds / 60)}:
                {String(stormSeconds % 60).padStart(2, '0')}
              </div>
            </div>
          )}

          {mode === 'survival' && (
            <div className="cq-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Выживание</div>
                <div className="mono" style={{ fontSize: '1.35rem', fontWeight: 800 }}>Счёт: {survivalScore}</div>
              </div>
              <div style={{ fontSize: '1.25rem' }} aria-label={`Жизни: ${survivalLives}`}>
                {'❤️'.repeat(Math.max(0, survivalLives))}
                {'🖤'.repeat(Math.max(0, 3 - survivalLives))}
              </div>
            </div>
          )}

          {/* Turn & Puzzle Info */}
          <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span className={`cq-badge ${orientation === 'w' ? 'cq-badge-accent' : ''}`} style={{ fontSize: '0.85rem' }}>
                {orientation === 'w' ? '⬜ Ход белых' : '⬛ Ход чёрных'}
              </span>
              {puzzle && (
                <span className="cq-badge mono" title={`Lichess рейтинг задачи: ${puzzle.rating}`}>
                  Сложность: {puzzleChessComEq} (Lichess {puzzle.rating})
                </span>
              )}
            </div>

            {mode === 'srs_mistakes' && (dueSrsCards?.length ?? 0) === 0 && (
              <p className="cq-muted">
                Сейчас в очереди «Работы над ошибками» нет просроченных карточек — показываем свежую тренировочную задачу!
              </p>
            )}

            {puzzle?.hint && (
              <div className="cq-card" style={{ padding: 10, background: 'var(--bg-surface-2)', fontSize: '0.84rem' }}>
                {puzzle.hint}
              </div>
            )}

            {mode === 'deep_calc' && puzzleStatus === 'solving' && (
              <div className="cq-card" style={{ padding: 12, background: 'var(--bg-surface-2)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: '0.86rem' }}>
                  <Brain size={16} color="var(--accent-primary)" />
                  Расчёт на глубину (без перемещения фигур)
                </div>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  Кликай ходы на доске в уме (за себя или всю линию), они запишутся ниже. Нажми «Проверить вариант», когда досчитаешь!
                </p>
                <div className="mono" style={{ fontSize: '0.88rem', minHeight: 24, color: 'var(--accent-gold)' }}>
                  {deepLineInput.length ? deepLineInput.join(' → ') : 'Твои ходы появятся здесь...'}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="cq-btn cq-btn-sm cq-btn-primary" onClick={handleSubmitDeepCalc}>
                    Проверить вариант
                  </button>
                  <button type="button" className="cq-btn cq-btn-sm" onClick={() => setDeepLineInput((l) => l.slice(0, -1))}>
                    <Undo2 size={14} /> Отмена
                  </button>
                </div>
              </div>
            )}

            {mode === 'blindfold' && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
                <span className="cq-muted">
                  <EyeOff size={14} style={{ verticalAlign: '-2px' }} /> Фигуры скрываются через 5 секунд
                </span>
                <button type="button" className="cq-btn cq-btn-sm" onClick={() => setBlindfoldHidden((v) => !v)}>
                  {blindfoldHidden ? 'Подглядеть (1с)' : 'Скрыть сейчас'}
                </button>
              </div>
            )}

            {/* Status Feedback */}
            {puzzleStatus === 'solved' && (
              <div
                className="cq-card"
                style={{ borderColor: 'var(--accent-emerald)', background: 'rgba(46, 229, 157, 0.1)' }}
              >
                <div style={{ fontWeight: 800, color: 'var(--accent-emerald)', marginBottom: 4 }}>
                  Задача решена!
                </div>
                <p style={{ fontSize: '0.84rem' }}>
                  «{mentor.lines.puzzleSolved[sessionStreak % mentor.lines.puzzleSolved.length]}»
                </p>
                {puzzle && (
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 8 }}>
                    {puzzle.themes.slice(0, 5).map((t) => (
                      <span key={t} className="cq-badge">{puzzleRepo.getThemeLabelRu(t)}</span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {puzzleStatus === 'failed' && (
              <div
                className="cq-card"
                style={{ borderColor: 'var(--accent-danger)', background: 'rgba(255, 92, 108, 0.1)' }}
              >
                <div style={{ fontWeight: 800, color: 'var(--accent-danger)', marginBottom: 4 }}>
                  <ShieldAlert size={15} style={{ verticalAlign: '-2px' }} /> Неверный ход!
                </div>
                <p style={{ fontSize: '0.84rem' }}>
                  «{mentor.lines.puzzleFailed[0]}»
                </p>
                {puzzle && (
                  <div className="mono" style={{ fontSize: '0.8rem', marginTop: 6, color: 'var(--text-secondary)' }}>
                    Эталонный ответ: {puzzle.moves[moveCursor]}
                  </div>
                )}
              </div>
            )}

            {hintText && (
              <div className="cq-card" style={{ padding: 10, background: 'var(--bg-surface-2)', fontSize: '0.85rem', color: 'var(--accent-gold)' }}>
                {hintText}
              </div>
            )}

            {/* Action Buttons */}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {puzzleStatus === 'solving' ? (
                <>
                  <button type="button" className="cq-btn cq-btn-sm" onClick={triggerHint}>
                    <HelpCircle size={14} /> Подсказка ({hintsUsed}/3) [H]
                  </button>
                  <button type="button" className="cq-btn cq-btn-sm" onClick={() => openCurator(fen, `Задача #${puzzle?.id}`)}>
                    <Sparkles size={14} /> Вопрос куратору
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="cq-btn cq-btn-primary" onClick={() => loadNextPuzzle()}>
                    Дальше [Пробел] <ArrowRight size={15} />
                  </button>
                  {puzzle && (
                    <button type="button" className="cq-btn" onClick={() => loadPuzzleIntoBoard(puzzle, mode)}>
                      <RotateCcw size={14} /> Повторить [Z]
                    </button>
                  )}
                  <button type="button" className="cq-btn" onClick={() => openCurator(fen, `Разбор задачи #${puzzle?.id}`)}>
                    <Sparkles size={14} /> Разбор с куратором
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Quick Stats */}
          <div className="cq-card" style={{ padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
            <span>
              <Layers size={14} style={{ verticalAlign: '-2px' }} /> В очереди повторения (SRS):{' '}
              <strong>{dueSrsCards?.length ?? 0}</strong>
            </span>
            <span>
              <Zap size={14} style={{ verticalAlign: '-2px' }} /> Точность последних 20:{' '}
              <strong className="mono">{Math.round(recentSuccessRate * 100)}%</strong>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
