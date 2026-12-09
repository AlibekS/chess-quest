import React, { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { useLiveQuery } from 'dexie-react-hooks';
import { Crown, Gift, Snowflake, Sparkles, Swords, Timer, Unlock } from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import type { EventProgressRecord, Puzzle } from '../types/models';
import { puzzleRepo } from '../modules/puzzles/PuzzleRepository';
import { ChessBoard2D } from '../components/board/ChessBoard2D';
import { stockfishClient, tryApplyUci } from '../workers/stockfishClient';
import { judgeBoardMove } from '../modules/puzzles/puzzleJudge';
import { audioVfx } from '../services/audioVfxService';
import { contentCache } from '../services/contentCache';

interface WinterEventConfig {
  id: string;
  title: string;
  subtitle: string;
  startDate: string;
  endDate: string;
  prologue: {
    title: string;
    description: string;
    /**
     * Lichess format: `fen` is the position BEFORE the opponent's move, `moves[0]` is that move,
     * then the solver's moves alternate with replies. Every line is checked by `npm run verify:content`.
     */
    puzzles: {
      id: string;
      title: string;
      fen: string;
      moves: string[];
      hint: string;
      rewardCoins: number;
      lichessId?: string;
    }[];
  };
  advent: {
    title: string;
    days: { day: number; date: string; title: string; theme: string; minRating: number; rewardCoins: number; gift: string }[];
  };
  newYearMarathon: {
    title: string;
    durationSec: number;
    targetScore: number;
    rewardCoins: number;
    description: string;
  };
  boss: {
    id: string;
    name: string;
    title: string;
    portrait: string;
    baseElo: number;
    weakenedElo: number;
    weaknessTheme: string;
    weaknessLabelRu: string;
    timeControl: { baseSec: number; incSec: number; playerBonusSec: number };
    taunts: Record<string, string>;
    stages: { stage: number; title: string; description: string; puzzleCount?: number; fen?: string }[];
  };
}

export const EventsPage: React.FC = () => {
  const {
    profile,
    grantRewards,
    updateSettings,
    pushToast,
    unlockAchievement,
    incrementAchievementProgress,
    updateQuestProgress,
  } = useAppStore();
  const base = import.meta.env.BASE_URL || '/';

  const cachedEvent = contentCache.getWinterEventSync<WinterEventConfig>();
  const [config, setConfig] = useState<WinterEventConfig | null>(cachedEvent);
  const [activeBoardMode, setActiveBoardMode] = useState<
    | null
    | { kind: 'prologue'; idx: number }
    | { kind: 'advent'; day: number; puzzle: Puzzle }
    | { kind: 'boss_stage1'; solved: number; total: number; puzzle: Puzzle }
    | { kind: 'boss_stage2' }
    | { kind: 'boss_stage3' }
  >(null);

  const [fen, setFen] = useState('');
  const [cursor, setCursor] = useState(0);
  const [bossHp, setBossHp] = useState(100);
  const [playerHp, setPlayerHp] = useState(100);
  const [bossTaunt, setBossTaunt] = useState(cachedEvent?.boss.taunts.intro ?? '');
  const [botThinking, setBotThinking] = useState(false);
  const [bossLastMove, setBossLastMove] = useState<{ from: string; to: string } | null>(null);
  const [stormTimer, setStormTimer] = useState(0);
  const [stormScore, setStormScore] = useState(0);
  const [stormPuzzle, setStormPuzzle] = useState<Puzzle | null>(null);
  const [stormCursor, setStormCursor] = useState(1);
  const chessRef = useRef(new Chess());

  const evProgress = useLiveQuery(
    () => (profile ? db.eventsProgress.get(`${profile.id}:winter-night-2026`) : undefined),
    [profile?.id]
  );

  useEffect(() => {
    if (config) return;
    contentCache
      .getWinterEvent<WinterEventConfig>()
      .then((d) => {
        setConfig(d);
        setBossTaunt(d.boss.taunts.intro);
      })
      .catch(() => {});
  }, [config]);

  useEffect(() => {
    if (stormTimer <= 0) return;
    const id = setInterval(() => {
      setStormTimer((t) => {
        if (t <= 1) {
          if (stormScore >= (config?.newYearMarathon.targetScore ?? 12)) {
            grantRewards({ coins: 220, xp: 200, reason: 'Новогодний Шторм 2026' });
          }
          pushToast({ title: `Новогодний Шторм завершён! Счёт: ${stormScore}`, kind: 'reward' });
          return 0;
        }
        return t - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [stormTimer, stormScore]);

  const ensureProgress = async (): Promise<EventProgressRecord> => {
    if (evProgress) return evProgress;
    const fresh: EventProgressRecord = {
      id: `${profile!.id}:winter-night-2026`,
      userId: profile!.id,
      eventId: 'winter-night-2026',
      prologueSolvedIds: [],
      adventClaimedDays: [],
      stormBestScore: 0,
      bossStageCleared: 0,
      unlockAllPhasesPreview: false,
      rewardsClaimed: false,
      updatedAt: Date.now(),
    };
    await db.eventsProgress.put(fresh);
    return fresh;
  };

  const toggleUnlockAll = async () => {
    const p = await ensureProgress();
    await db.eventsProgress.put({
      ...p,
      unlockAllPhasesPreview: !p.unlockAllPhasesPreview,
      updatedAt: Date.now(),
    });
  };

  const startProloguePuzzle = (idx: number) => {
    if (!config) return;
    const pz = config.prologue.puzzles[idx];
    if (!pz) return;
    const c = new Chess(pz.fen);
    if (pz.moves[0]) tryApplyUci(c, pz.moves[0]);
    chessRef.current = c;
    setFen(c.fen());
    setCursor(1);
    setActiveBoardMode({ kind: 'prologue', idx });
  };

  const startAdventDay = async (dayObj: WinterEventConfig['advent']['days'][number]) => {
    const p = await puzzleRepo.getNextPuzzle({
      targetLichessRating: dayObj.minRating,
      themes: [dayObj.theme],
    });
    const c = new Chess(p.fen);
    if (p.moves[0]) c.move({ from: p.moves[0].slice(0, 2), to: p.moves[0].slice(2, 4), promotion: p.moves[0][4] });
    chessRef.current = c;
    setFen(c.fen());
    setCursor(1);
    setActiveBoardMode({ kind: 'advent', day: dayObj.day, puzzle: p });
  };

  const startBossStage1 = async () => {
    const p = await puzzleRepo.getNextPuzzle({ targetLichessRating: 1850, themes: ['exposedKing', 'sacrifice'] });
    const c = new Chess(p.fen);
    if (p.moves[0]) c.move({ from: p.moves[0].slice(0, 2), to: p.moves[0].slice(2, 4), promotion: p.moves[0][4] });
    chessRef.current = c;
    setFen(c.fen());
    setCursor(1);
    setBossTaunt('Покажи, как ты вскрываешь оборону короля!');
    setActiveBoardMode({ kind: 'boss_stage1', solved: 0, total: 4, puzzle: p });
  };

  const startBossStage2 = () => {
    const startFen = config?.boss.stages[1]?.fen ?? '3R4/8/2K5/3P4/8/8/4r3/3k4 w - - 0 1';
    chessRef.current = new Chess(startFen);
    setFen(startFen);
    setBossHp(100);
    setPlayerHp(100);
    setBossTaunt('Удержи и реализуй этот ледяной ладейный эндшпиль за 10 ходов или доведи до мата!');
    setBossLastMove(null);
    setActiveBoardMode({ kind: 'boss_stage2' });
  };

  const startBossStage3 = () => {
    const c = new Chess();
    chessRef.current = c;
    setFen(c.fen());
    setBossHp(100);
    setPlayerHp(100);
    setBossTaunt(config?.boss.taunts.intro ?? '');
    setBossLastMove(null);
    setActiveBoardMode({ kind: 'boss_stage3' });
  };

  const startNewYearStorm = async () => {
    setStormScore(0);
    setStormTimer(180);
    const p = await puzzleRepo.getNextPuzzle({ targetLichessRating: 1650 });
    const c = new Chess(p.fen);
    if (p.moves[0]) c.move({ from: p.moves[0].slice(0, 2), to: p.moves[0].slice(2, 4), promotion: p.moves[0][4] });
    chessRef.current = c;
    setStormPuzzle(p);
    setStormCursor(1);
  };

  const grantWinterSetRewards = async () => {
    if (!profile) return;
    const now = Date.now();
    const rewardIds = [
      'item-theme-winter',
      'item-pieces-ice',
      'item-board-glacier',
      'item-vfx-frost',
      'item-frame-frost',
      'item-title-snow-gm',
    ];
    for (const itemId of rewardIds) {
      await db.inventory.put({
        id: `${profile.id}:${itemId}`,
        userId: profile.id,
        itemId,
        acquiredAt: now,
        source: 'event',
        spentCoins: 0,
      });
    }
    await unlockAchievement('ach-win-boss');
    await grantRewards({ coins: 600, xp: 450, reason: 'Победа над боссом «Ледяной Ферзь» 2026' });
    await updateQuestProgress('boss_stage', 1);
    pushToast({
      title: 'ЛЕДЯНОЙ ФЕРЗЬ ПОВЕРЖЕН!',
      subtitle: 'Открыты тема «Зимний вечер», фигуры «Ледяной хрусталь», титул «Снежный гроссмейстер 2026» и +600 Знаний!',
      kind: 'achievement',
    });
  };

  const handleEventBoardMove = async (from: string, to: string, promo?: 'q' | 'r' | 'b' | 'n') => {
    if (!activeBoardMode || !profile || !config || botThinking) return false;
    const pack = profile.settings.soundPack;
    const vol = profile.settings.soundVolume;

    if (activeBoardMode.kind === 'prologue') {
      const pz = config.prologue.puzzles[activeBoardMode.idx];
      const expected = pz.moves[cursor];
      const judged = await judgeBoardMove(chessRef.current, from, to, promo, expected);
      if (!judged || chessRef.current.fen() !== judged.fenBefore) return false;
      const uci = judged.uci;
      if (judged.verdict !== 'wrong') {
        if (!tryApplyUci(chessRef.current, uci)) return false;
        setFen(chessRef.current.fen());
        audioVfx.playMove(pack, vol);
        const next = cursor + 1;
        if (next >= pz.moves.length || judged.verdict !== 'correct') {
          audioVfx.playSuccess(pack, vol);
          const pr = await ensureProgress();
          const solvedIds = Array.from(new Set([...pr.prologueSolvedIds, pz.id]));
          await db.eventsProgress.put({ ...pr, prologueSolvedIds: solvedIds, updatedAt: Date.now() });
          await grantRewards({ coins: pz.rewardCoins, xp: 40, reason: `Зимний пролог: ${pz.title}` });
          if (solvedIds.length >= 3) await unlockAchievement('ach-win-prologue');
          setActiveBoardMode(null);
        } else {
          setCursor(next + 1);
          setTimeout(() => {
            const rep = pz.moves[next];
            if (rep) {
              chessRef.current.move({ from: rep.slice(0, 2), to: rep.slice(2, 4), promotion: rep[4] });
              setFen(chessRef.current.fen());
            }
          }, 220);
        }
        return true;
      }
      audioVfx.playError(pack, vol);
      return false;
    }

    if (activeBoardMode.kind === 'advent') {
      const p = activeBoardMode.puzzle;
      const expected = p.moves[cursor];
      const judged = await judgeBoardMove(chessRef.current, from, to, promo, expected);
      if (!judged || chessRef.current.fen() !== judged.fenBefore) return false;
      const uci = judged.uci;
      if (judged.verdict !== 'wrong') {
        if (!tryApplyUci(chessRef.current, uci)) return false;
        setFen(chessRef.current.fen());
        audioVfx.playMove(pack, vol);
        const next = cursor + 1;
        if (next >= p.moves.length || judged.verdict !== 'correct') {
          audioVfx.playSuccess(pack, vol);
          const pr = await ensureProgress();
          const claimed = Array.from(new Set([...pr.adventClaimedDays, activeBoardMode.day]));
          await db.eventsProgress.put({ ...pr, adventClaimedDays: claimed, updatedAt: Date.now() });
          const dayInfo = config.advent.days.find((d) => d.day === activeBoardMode.day);
          await grantRewards({ coins: dayInfo?.rewardCoins ?? 50, xp: 65, reason: `Адвент День ${activeBoardMode.day}` });
          await incrementAchievementProgress('ach-win-advent6', 1);
          await incrementAchievementProgress('ach-win-advent12', 1);
          setActiveBoardMode(null);
        } else {
          setCursor(next + 1);
          setTimeout(() => {
            const rep = p.moves[next];
            if (rep) {
              chessRef.current.move({ from: rep.slice(0, 2), to: rep.slice(2, 4), promotion: rep[4] });
              setFen(chessRef.current.fen());
            }
          }, 220);
        }
        return true;
      }
      audioVfx.playError(pack, vol);
      return false;
    }

    if (activeBoardMode.kind === 'boss_stage1') {
      const p = activeBoardMode.puzzle;
      const expected = p.moves[cursor];
      const judged = await judgeBoardMove(chessRef.current, from, to, promo, expected);
      if (!judged || chessRef.current.fen() !== judged.fenBefore) return false;
      const uci = judged.uci;
      if (judged.verdict !== 'wrong') {
        if (!tryApplyUci(chessRef.current, uci)) return false;
        setFen(chessRef.current.fen());
        const next = cursor + 1;
        if (next >= p.moves.length || judged.verdict !== 'correct') {
          const nextSolved = activeBoardMode.solved + 1;
          audioVfx.playSuccess(pack, vol);
          if (nextSolved >= activeBoardMode.total) {
            const pr = await ensureProgress();
            await db.eventsProgress.put({ ...pr, bossStageCleared: Math.max(pr.bossStageCleared, 1), updatedAt: Date.now() });
            await updateQuestProgress('boss_stage', 1);
            pushToast({ title: 'Этап 1 пройден!', subtitle: 'Рейтинг Ледяного Ферзя снижен до 1490!', kind: 'reward' });
            setActiveBoardMode(null);
          } else {
            const np = await puzzleRepo.getNextPuzzle({ targetLichessRating: 1850, themes: ['exposedKing', 'sacrifice'] });
            const nc = new Chess(np.fen);
            if (np.moves[0]) nc.move({ from: np.moves[0].slice(0, 2), to: np.moves[0].slice(2, 4), promotion: np.moves[0][4] });
            chessRef.current = nc;
            setFen(nc.fen());
            setCursor(1);
            setActiveBoardMode({ kind: 'boss_stage1', solved: nextSolved, total: 4, puzzle: np });
          }
        } else {
          setCursor(next + 1);
          setTimeout(() => {
            const rep = p.moves[next];
            if (rep) {
              chessRef.current.move({ from: rep.slice(0, 2), to: rep.slice(2, 4), promotion: rep[4] });
              setFen(chessRef.current.fen());
            }
          }, 220);
        }
        return true;
      }
      return false;
    }

    // Live Fight: Boss Stage 2 (Endgame) or Stage 3 (Full Duel)
    if (activeBoardMode.kind === 'boss_stage2' || activeBoardMode.kind === 'boss_stage3') {
      if (chessRef.current.turn() !== 'w') return false;
      const mv = tryApplyUci(chessRef.current, `${from}${to}${promo ?? ''}`);
      if (!mv) return false;
      setFen(chessRef.current.fen());
      setBossLastMove({ from: mv.from, to: mv.to });
      audioVfx.playMoveResult(pack, vol, mv, chessRef.current);
      const stageNum = activeBoardMode.kind === 'boss_stage2' ? 2 : 3;

      const handleGameOver = async (): Promise<boolean> => {
        const c = chessRef.current;
        if (!c.isGameOver()) return false;
        const playerMated = c.isCheckmate() && c.turn() === 'w';
        const playerWon = c.isCheckmate() && c.turn() === 'b';
        if (playerWon || (stageNum === 2 && c.isDraw())) {
          const pr = await ensureProgress();
          await db.eventsProgress.put({ ...pr, bossStageCleared: Math.max(pr.bossStageCleared, stageNum), updatedAt: Date.now() });
          audioVfx.playGameEnd(pack, vol, playerWon ? 'win' : 'draw');
          if (stageNum === 3) await grantWinterSetRewards();
          else pushToast({ title: 'Этап 2 против Ледяного Ферзя пройден!', kind: 'reward' });
        } else if (playerMated) {
          audioVfx.playGameEnd(pack, vol, 'loss');
          pushToast({ title: 'Ледяной Ферзь победил в этот раз', subtitle: 'Попробуй реванш — этапы сохранены!', kind: 'error' });
        } else {
          audioVfx.playGameEnd(pack, vol, 'draw');
          pushToast({ title: 'Ничья с Ледяным Ферзём', subtitle: 'Для победы в финальном этапе нужен мат. Попробуй ещё раз!', kind: 'info' });
        }
        setActiveBoardMode(null);
        return true;
      };

      if (await handleGameOver()) return true;

      // Boss Stockfish Move + HP bar update
      setBotThinking(true);
      try {
        const pr = await ensureProgress();
        const bossElo = pr.bossStageCleared >= 1 ? config.boss.weakenedElo : config.boss.baseElo;
        const fenBefore = chessRef.current.fen();
        const res = await stockfishClient.getBotMove(fenBefore, { elo: bossElo, style: 'aggressive', movetimeMs: 550 });
        if (chessRef.current.fen() !== fenBefore) return true;
        let bossMv = tryApplyUci(chessRef.current, res.uci);
        if (!bossMv) {
          const legal = chessRef.current.moves({ verbose: true });
          const pick = legal[Math.floor(Math.random() * legal.length)];
          if (pick) bossMv = tryApplyUci(chessRef.current, `${pick.from}${pick.to}${pick.promotion ?? ''}`);
        }
        if (bossMv) {
          setFen(chessRef.current.fen());
          setBossLastMove({ from: bossMv.from, to: bossMv.to });
          audioVfx.playMoveResult(pack, vol, bossMv, chessRef.current);
          const clampedEval = Math.max(-500, Math.min(500, res.evalWhiteCp));
          setBossHp(Math.round(50 - clampedEval / 12));
          setPlayerHp(Math.round(50 + clampedEval / 12));
          if (clampedEval > 180) setBossTaunt(config.boss.taunts.playerAdvantage);
          else if (clampedEval < -180) setBossTaunt(config.boss.taunts.bossAdvantage);

          if (await handleGameOver()) return true;
          if (stageNum === 2 && chessRef.current.history().length >= 16) {
            // Survived/converted 8 full moves in stage 2
            await db.eventsProgress.put({ ...pr, bossStageCleared: Math.max(pr.bossStageCleared, 2), updatedAt: Date.now() });
            pushToast({ title: 'Этап 2 пройден! Эндшпиль под контролем!', kind: 'reward' });
            setActiveBoardMode(null);
          }
        }
      } finally {
        setBotThinking(false);
      }
      return true;
    }

    return false;
  };

  // The solver's side stays fixed for the whole encounter (the board must not flip while the opponent replies)
  const fenTurn = (f: string): 'w' | 'b' => (f.split(' ')[1] === 'b' ? 'b' : 'w');
  const opposite = (c: 'w' | 'b'): 'w' | 'b' => (c === 'w' ? 'b' : 'w');
  const eventSolverColor: 'w' | 'b' = !activeBoardMode
    ? 'w'
    : activeBoardMode.kind === 'boss_stage2' || activeBoardMode.kind === 'boss_stage3'
      ? 'w'
      : activeBoardMode.kind === 'prologue'
        ? opposite(fenTurn(config?.prologue.puzzles[activeBoardMode.idx]?.fen ?? fen))
        : opposite(fenTurn(activeBoardMode.puzzle.fen));

  // Last move of the puzzle board (the opponent's setup move first, like on Lichess); `fen` changes on every move
  const puzzleHistory = fen ? chessRef.current.history({ verbose: true }) : [];
  const puzzleLastMoveObj = puzzleHistory[puzzleHistory.length - 1];
  const puzzleLastMove = puzzleLastMoveObj ? { from: puzzleLastMoveObj.from, to: puzzleLastMoveObj.to } : null;

  if (!profile || !config) return <div className="cq-card">Загрузка зимнего события 2026...</div>;

  const todayIso = new Date().toISOString().slice(0, 10);
  const unlockAll = evProgress?.unlockAllPhasesPreview ?? false;
  const stageCleared = evProgress?.bossStageCleared ?? 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Event Hero */}
      <section
        className="cq-card-elevated"
        style={{
          background: 'linear-gradient(145deg, rgba(13, 35, 62, 0.96), rgba(16, 23, 35, 0.96))',
          borderColor: 'rgba(109, 224, 255, 0.4)',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <img
              src={`${base}${config.boss.portrait}`}
              alt={config.boss.name}
              style={{ width: 72, height: 72, borderRadius: 16, objectFit: 'cover', border: '2px solid var(--accent-ice)' }}
            />
            <div>
              <span className="cq-badge cq-badge-accent">
                <Snowflake size={13} /> 20.12.2026 — 10.01.2027 (+ Пролог с 8.12)
              </span>
              <h1 className="cq-title-xl" style={{ marginTop: 4 }}>{config.title}</h1>
              <p className="cq-muted">{config.subtitle}</p>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="cq-btn cq-btn-sm" onClick={() => updateSettings({ theme: 'winter-ice' })}>
              <Snowflake size={14} /> Включить зимнюю тему
            </button>
            <button
              type="button"
              className={`cq-btn cq-btn-sm ${unlockAll ? 'cq-btn-gold' : 'cq-btn-primary'}`}
              onClick={toggleUnlockAll}
            >
              <Unlock size={14} />
              {unlockAll ? 'Музей событий: все фазы открыты ✓' : 'Открыть все фазы сейчас / Музей'}
            </button>
          </div>
        </div>
      </section>

      {/* Active Encounter Overlay */}
      {activeBoardMode && (
        <div className="cq-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h3 className="cq-title-md">
              {activeBoardMode.kind === 'prologue' && config.prologue.puzzles[activeBoardMode.idx]?.title}
              {activeBoardMode.kind === 'advent' && `Адвент · День ${activeBoardMode.day}`}
              {activeBoardMode.kind === 'boss_stage1' && `Босс Этап 1: Расколоть щит (${activeBoardMode.solved}/${activeBoardMode.total})`}
              {activeBoardMode.kind === 'boss_stage2' && 'Босс Этап 2: Ледяной эндшпиль'}
              {activeBoardMode.kind === 'boss_stage3' && 'ФИНАЛЬНАЯ ДУЭЛЬ: ЛЕДЯНОЙ ФЕРЗЬ'}
            </h3>
            <div style={{ display: 'flex', gap: 8 }}>
              {activeBoardMode.kind === 'boss_stage3' && (
                <button
                  type="button"
                  className="cq-btn cq-btn-sm cq-btn-gold"
                  onClick={async () => {
                    // Resign or test victory? No cheating: just allow forfeiting back
                    setActiveBoardMode(null);
                  }}
                >
                  Свернуть арену
                </button>
              )}
              <button type="button" className="cq-btn cq-btn-sm" onClick={() => setActiveBoardMode(null)}>
                Закрыть
              </button>
            </div>
          </div>

          {(activeBoardMode.kind === 'boss_stage2' || activeBoardMode.kind === 'boss_stage3') && (
            <div className="cq-card" style={{ background: 'var(--bg-surface-2)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 12, alignItems: 'center' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 800 }}>
                    <span>{profile.displayName}</span>
                    <span>{playerHp}%</span>
                  </div>
                  <div className="cq-progress-track">
                    <div className="cq-progress-fill" style={{ width: `${playerHp}%` }} />
                  </div>
                </div>
                <span className="cq-badge cq-badge-danger mono">VS</span>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 800 }}>
                    <span>Ледяной Ферзь</span>
                    <span>{bossHp}%</span>
                  </div>
                  <div className="cq-progress-track">
                    <div
                      className="cq-progress-fill"
                      style={{ width: `${bossHp}%`, background: 'linear-gradient(90deg, var(--accent-ice), var(--accent-danger))' }}
                    />
                  </div>
                </div>
              </div>
              <p style={{ fontSize: '0.84rem', fontStyle: 'italic', color: 'var(--accent-ice)' }}>«{bossTaunt}»</p>
            </div>
          )}

          <div className="cq-board-workspace">
            <ChessBoard2D
              fen={fen}
              orientation={eventSolverColor}
              movableColor={eventSolverColor}
              pieceSet={profile.settings.pieceSet}
              moveEffect="frost-shatter"
              showCoordinates={profile.settings.showCoordinates}
              interactive={!botThinking}
              lastMove={activeBoardMode.kind === 'boss_stage2' || activeBoardMode.kind === 'boss_stage3' ? bossLastMove : puzzleLastMove}
              onMoveAttempt={handleEventBoardMove}
            />
            <div className="cq-card">
              <h4 className="cq-title-md">Ход {fen.split(' ')[1] === 'b' ? 'чёрных' : 'белых'}</h4>
              <p className="cq-muted" style={{ marginTop: 6 }}>
                {activeBoardMode.kind === 'prologue'
                  ? config.prologue.puzzles[activeBoardMode.idx]?.hint
                  : activeBoardMode.kind === 'boss_stage3'
                    ? `Сила босса: ${stageCleared >= 1 ? config.boss.weakenedElo : config.boss.baseElo} Elo. Победи Ледяного Ферзя, чтобы забрать всю зимнюю коллекцию!`
                    : 'Найди сильнейшую линию на доске.'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Prologue (Active immediately in Dec 2026) */}
      <div className="cq-card">
        <h3 className="cq-title-md" style={{ marginBottom: 6 }}>{config.prologue.title}</h3>
        <p className="cq-muted" style={{ marginBottom: 12 }}>{config.prologue.description}</p>
        <div className="cq-grid-3">
          {config.prologue.puzzles.map((pz, idx) => {
            const done = evProgress?.prologueSolvedIds.includes(pz.id);
            return (
              <div key={pz.id} className="cq-card" style={{ background: 'var(--bg-surface-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: '0.88rem' }}>{pz.title}</div>
                  <div className="mono" style={{ fontSize: '0.75rem', color: 'var(--accent-gold)' }}>+{pz.rewardCoins} ✦</div>
                </div>
                <button type="button" className={`cq-btn cq-btn-sm ${done ? '' : 'cq-btn-primary'}`} onClick={() => startProloguePuzzle(idx)}>
                  {done ? 'Решено ✓' : 'Решить'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Phase 1: 12-Day Advent Calendar */}
      <div className="cq-card">
        <h3 className="cq-title-md" style={{ marginBottom: 10 }}>{config.advent.title}</h3>
        <div className="cq-grid-4">
          {config.advent.days.map((d) => {
            const claimed = evProgress?.adventClaimedDays.includes(d.day);
            const openByDate = todayIso >= d.date || unlockAll;
            return (
              <div
                key={d.day}
                className="cq-card"
                style={{
                  padding: 12,
                  background: 'var(--bg-surface-2)',
                  opacity: openByDate ? 1 : 0.6,
                  borderColor: claimed ? 'var(--accent-emerald)' : 'var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    <span>{d.date}</span>
                    <Gift size={13} color="var(--accent-gold)" />
                  </div>
                  <div style={{ fontWeight: 800, fontSize: '0.86rem', marginTop: 3 }}>{d.title}</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--accent-ice)', marginTop: 2 }}>{d.gift}</div>
                </div>
                <button
                  type="button"
                  disabled={!openByDate}
                  className={`cq-btn cq-btn-sm ${claimed ? '' : 'cq-btn-primary'}`}
                  onClick={() => startAdventDay(d)}
                >
                  {claimed ? 'Открыт ✓' : openByDate ? 'Открыть подарок' : `Откроется ${d.date}`}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Phase 2: New Year Storm + Phase 3: Ice Queen Boss */}
      <div className="cq-grid-2">
        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 className="cq-title-md">{config.newYearMarathon.title}</h3>
          <p className="cq-muted">{config.newYearMarathon.description}</p>
          {stormTimer > 0 && stormPuzzle ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}>
                <span className="mono" style={{ color: 'var(--accent-gold)' }}>Счёт: {stormScore}</span>
                <span className="mono" style={{ color: 'var(--accent-ice)' }}><Timer size={14} /> {stormTimer}с</span>
              </div>
              <ChessBoard2D
                fen={chessRef.current.fen()}
                orientation={chessRef.current.turn()}
                onMoveAttempt={async (from, to, promo) => {
                  const exp = stormPuzzle.moves[stormCursor];
                  const judged = await judgeBoardMove(chessRef.current, from, to, promo, exp);
                  if (!judged || chessRef.current.fen() !== judged.fenBefore) return false;
                  if (judged.verdict !== 'wrong') {
                    if (!tryApplyUci(chessRef.current, judged.uci)) return false;
                    const nxt = stormCursor + 1;
                    if (nxt >= stormPuzzle.moves.length || judged.verdict !== 'correct') {
                      setStormScore((s) => s + 1);
                      const np = await puzzleRepo.getNextPuzzle({ targetLichessRating: 1680 + stormScore * 35 });
                      const nc = new Chess(np.fen);
                      if (np.moves[0]) nc.move({ from: np.moves[0].slice(0, 2), to: np.moves[0].slice(2, 4), promotion: np.moves[0][4] });
                      chessRef.current = nc;
                      setStormPuzzle(np);
                      setStormCursor(1);
                    } else {
                      setStormCursor(nxt + 1);
                      const rep = stormPuzzle.moves[nxt];
                      if (rep) tryApplyUci(chessRef.current, rep);
                    }
                    return true;
                  }
                  setStormTimer((t) => Math.max(0, t - 10));
                  return false;
                }}
              />
            </div>
          ) : (
            <button
              type="button"
              className="cq-btn cq-btn-primary"
              disabled={!unlockAll && todayIso < '2026-12-31'}
              onClick={startNewYearStorm}
            >
              <Sparkles size={16} /> Запустить Новогодний Шторм (3 мин)
            </button>
          )}
        </div>

        <div className="cq-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="cq-title-md">Босс: {config.boss.name}</h3>
            <span className="cq-badge cq-badge-gold"><Crown size={13} /> Пройдено этапов: {stageCleared}/3</span>
          </div>
          <p className="cq-muted">Уязвимость босса: <strong>{config.boss.weaknessLabelRu}</strong></p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              className={`cq-btn cq-btn-sm ${stageCleared >= 1 ? '' : 'cq-btn-primary'}`}
              disabled={!unlockAll && todayIso < '2027-01-01'}
              onClick={startBossStage1}
            >
              <Swords size={14} /> {config.boss.stages[0].title} {stageCleared >= 1 ? '✓' : ''}
            </button>
            <button
              type="button"
              className={`cq-btn cq-btn-sm ${stageCleared >= 2 ? '' : 'cq-btn-primary'}`}
              disabled={!unlockAll && todayIso < '2027-01-01'}
              onClick={startBossStage2}
            >
              <Swords size={14} /> {config.boss.stages[1].title} {stageCleared >= 2 ? '✓' : ''}
            </button>
            <button
              type="button"
              className="cq-btn cq-btn-gold"
              disabled={!unlockAll && todayIso < '2027-01-01'}
              onClick={startBossStage3}
            >
              <Crown size={15} /> {config.boss.stages[2].title} {stageCleared >= 3 ? '✓' : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
