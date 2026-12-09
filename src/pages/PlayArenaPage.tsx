import React, { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Brain,
  Download,
  Flag,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Swords,
  Timer,
  Zap,
} from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import { SPAR_BOTS, type SparBotPersona } from '../data/characters';
import type { GameRecord, SpacedRepetitionCard } from '../types/models';
import { ChessBoard2D } from '../components/board/ChessBoard2D';
import { stockfishClient, tryApplyUci } from '../workers/stockfishClient';
import { analyzeCompletedGame, matchOpeningFromEco, type EcoEntry } from '../modules/diagnostic/MotifDetector';
import { fetchRecentExternalGames, type ImportedGamePreview } from '../services/externalChessApi';
import { audioVfx } from '../services/audioVfxService';

const TIME_CONTROLS = [
  { label: '1+0', baseSec: 60, incSec: 0 },
  { label: '3+2', baseSec: 180, incSec: 2 },
  { label: '5+0', baseSec: 300, incSec: 0 },
  { label: '10+0', baseSec: 600, incSec: 0 },
  { label: '15+10', baseSec: 900, incSec: 10 },
];

const START_POSITIONS = [
  { id: 'start', label: 'Стандартная позиция', fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' },
  { id: 'italian', label: 'Итальянская табия (C50)', fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3' },
  { id: 'sicilian', label: 'Сицилианка Найдорф', fen: 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6' },
  { id: 'london', label: 'Лондонская система', fen: 'rnbqkb1r/ppp1pppp/5n2/3p4/3P1B2/5N2/PPP1PPPP/RN1QKB1R w KQkq - 4 4' },
];

const TIME_TROUBLE_DRILLS = [
  {
    id: 'tt-1',
    title: 'Реализация +2.8 без зевка в цейтноте',
    fen: '3r2k1/5ppp/p3p3/1p6/3Q4/P3P3/1P3PPP/3R2K1 w - - 0 25',
    playerColor: 'w' as const,
    goal: 'Не зевни 1-ю горизонталь и доведи лишнего ферзя/перевес до победы за 30с+1!',
  },
  {
    id: 'tt-2',
    title: 'Острая защита с 30 секундами',
    fen: 'r2q1rk1/ppp2ppp/2n5/3np1N1/2B5/8/PPPP1PPP/R1BQ1RK1 b - - 0 10',
    playerColor: 'b' as const,
    goal: 'Удержи атаку белых на f7 и перейди в контратаку без потери фигуры.',
  },
  {
    id: 'tt-3',
    title: 'Проходная под тиканье флага',
    fen: '6k1/5pp1/7p/3P4/2R5/8/5PPP/6K1 w - - 0 38',
    playerColor: 'w' as const,
    goal: 'Продвинь проходную пешку d5 и выиграй эндшпиль за 30 секунд.',
  },
];

const GM_GUESS_GAMES = [
  {
    id: 'gm-tal',
    title: 'М. Таль — стратегическое давление и жертва (Ботвинник 1960, фрагмент)',
    fen: 'r1bq1rk1/pp1n1pbp/2pp1np1/4p3/2PPP3/2N1BP2/PP1QN1PP/R3KB1R w KQ - 0 9',
    moves: ['e1c1', 'a7a6', 'g2g4', 'b7b5', 'e2g3'],
    notes: [
      'Длинная рокировка готовит штурм королевского фланга.',
      'Накат g2-g4 захватывает пространство против фианкетто.',
      'Переброска коня на g3-f5 — классическая маневренная подготовка атаки.',
    ],
  },
  {
    id: 'gm-carlsen',
    title: 'М. Карлсен — зажим структуры и активизация ладьи',
    fen: 'r2q1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 9',
    moves: ['f1e1', 'd8c7', 'd4c5', 'e7c5', 'e3e4'],
    notes: [
      'Ладья встаёт на полуоткрытую линию e под прорыв e3-e4.',
      'Размен dc5 открывает диагонали для собственных слонов.',
      'Прорыв e3-e4 захватывает центр и оживляет всю армию белых.',
    ],
  },
];

export const PlayArenaPage: React.FC = () => {
  const {
    profile,
    grantRewards,
    pushToast,
    incrementAchievementProgress,
    unlockAchievement,
    updateQuestProgress,
    openCurator,
  } = useAppStore();
  const base = import.meta.env.BASE_URL || '/';

  const [tab, setTab] = useState<'spar' | 'time_trouble' | 'gm_guess' | 'opening_lab'>('spar');

  // Sparring setup & live state
  const [selectedBot, setSelectedBot] = useState<SparBotPersona>(SPAR_BOTS[0]);
  const [botElo, setBotElo] = useState(SPAR_BOTS[0].defaultElo);
  const [tcIdx, setTcIdx] = useState(2); // 5+0
  const [playerColor, setPlayerColor] = useState<'w' | 'b'>('w');
  const [startPosId, setStartPosId] = useState('start');
  const [liveGame, setLiveGame] = useState<GameRecord | null>(null);
  const [fen, setFen] = useState(START_POSITIONS[0].fen);
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [clocksMs, setClocksMs] = useState({ w: 300_000, b: 300_000 });
  const [botThinking, setBotThinking] = useState(false);
  const [botTaunt, setBotTaunt] = useState<string | null>(null);
  const [reviewedGame, setReviewedGame] = useState<GameRecord | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const chessRef = useRef(new Chess());
  // Mirrors of live-game state for async callbacks (engine replies, timers): avoids stale closures
  const liveGameRef = useRef<GameRecord | null>(null);
  const clocksRef = useRef({ w: 300_000, b: 300_000 });
  const finishingRef = useRef(false);
  const botBusyRef = useRef(false);
  const setLive = (g: GameRecord | null) => {
    liveGameRef.current = g;
    setLiveGame(g);
  };
  const setClocks = (c: { w: number; b: number }) => {
    clocksRef.current = c;
    setClocksMs(c);
  };

  // GM Guess state
  const [gmIdx, setGmIdx] = useState(0);
  const [gmMoveCursor, setGmMoveCursor] = useState(0);
  const [gmScoreSum, setGmScoreSum] = useState(0);
  const [gmFeedback, setGmFeedback] = useState<string | null>(null);
  const [gmFen, setGmFen] = useState(GM_GUESS_GAMES[0].fen);

  // Opening Lab & External Import state
  const [importedGames, setImportedGames] = useState<ImportedGamePreview[]>([]);
  const [loadingImports, setLoadingImports] = useState(false);
  const [ecoList, setEcoList] = useState<EcoEntry[]>([]);
  const [customPgn, setCustomPgn] = useState('');
  const [openingQuizPos, setOpeningQuizPos] = useState<{ fen: string; eco: string; hint: string } | null>(null);

  const recentGames = useLiveQuery(
    () =>
      profile
        ? db.games
            .where('userId')
            .equals(profile.id)
            .filter((g) => g.kind === 'spar' || g.kind === 'time_trouble')
            .reverse()
            .limit(10)
            .toArray()
        : [],
    [profile?.id]
  );

  useEffect(() => {
    fetch(`${base}data/eco-openings.json`)
      .then((r) => r.json())
      .then(setEcoList)
      .catch(() => {});
  }, [base]);

  // Clock ticker
  useEffect(() => {
    if (!liveGame || liveGame.status !== 'in_progress') return;
    let prevTs = Date.now();
    const id = setInterval(() => {
      if (finishingRef.current) return;
      const now = Date.now();
      const dt = now - prevTs;
      prevTs = now;
      const t = chessRef.current.turn();
      const nextVal = Math.max(0, clocksRef.current[t] - dt);
      setClocks({ ...clocksRef.current, [t]: nextVal });
      if (nextVal <= 0) {
        void finishLiveGame(t === 'w' ? '0-1' : '1-0', 'Время вышло');
      }
    }, 250);
    return () => clearInterval(id);
  }, [liveGame?.id, liveGame?.status]);

  const soundFor = () => ({
    pack: profile?.settings.soundPack ?? 'lichess-standard',
    vol: profile?.settings.soundVolume ?? 0.7,
  });

  const resultFromBoard = (): { result: '1-0' | '0-1' | '1/2-1/2'; termination: string } | null => {
    const c = chessRef.current;
    if (!c.isGameOver()) return null;
    if (c.isCheckmate()) return { result: c.turn() === 'w' ? '0-1' : '1-0', termination: 'Мат' };
    if (c.isStalemate()) return { result: '1/2-1/2', termination: 'Пат' };
    if (c.isThreefoldRepetition()) return { result: '1/2-1/2', termination: 'Троекратное повторение' };
    if (c.isInsufficientMaterial()) return { result: '1/2-1/2', termination: 'Недостаточно материала' };
    return { result: '1/2-1/2', termination: 'Ничья (правило 50 ходов)' };
  };

  const startSparGame = async (customStart?: { fen: string; color: 'w' | 'b'; baseSec: number; incSec: number; kind: 'spar' | 'time_trouble' }) => {
    if (!profile) return;
    const startFen = customStart?.fen ?? (START_POSITIONS.find((s) => s.id === startPosId)?.fen ?? START_POSITIONS[0].fen);
    const tc = customStart ? { label: `${customStart.baseSec}с+${customStart.incSec}`, baseSec: customStart.baseSec, incSec: customStart.incSec } : TIME_CONTROLS[tcIdx];
    const pColor = customStart?.color ?? playerColor;
    let c: Chess;
    try {
      c = new Chess(startFen);
    } catch {
      pushToast({ title: 'Некорректная стартовая позиция', kind: 'error' });
      return;
    }
    chessRef.current = c;
    finishingRef.current = false;

    const clocks = { w: tc.baseSec * 1000, b: tc.baseSec * 1000 };
    const game: GameRecord = {
      id: `spar-${Date.now()}`,
      userId: profile.id,
      kind: customStart?.kind ?? 'spar',
      botId: selectedBot.id,
      botElo,
      playerColor: pColor,
      timeControl: tc,
      pgn: '',
      fen: c.fen(),
      clocksMs: clocks,
      lastMoveTs: Date.now(),
      status: 'in_progress',
      ts: Date.now(),
    };
    await db.games.put(game);
    setReviewedGame(null);
    setFen(c.fen());
    setLastMove(null);
    setClocks(clocks);
    setBotTaunt(selectedBot.taunts[0]);
    setLive(game);
    // If the bot moves first, the watchdog effect below starts it.
  };

  const botPlayTurn = async () => {
    const game = liveGameRef.current;
    if (!game || game.status !== 'in_progress' || finishingRef.current || botBusyRef.current) return;
    if (chessRef.current.isGameOver()) return;
    const bColor = game.playerColor === 'w' ? 'b' : 'w';
    if (chessRef.current.turn() !== bColor) return;

    botBusyRef.current = true;
    setBotThinking(true);
    const fenAtStart = chessRef.current.fen();
    try {
      let res = { uci: '', evalWhiteCp: 0 };
      try {
        res = await stockfishClient.getBotMove(fenAtStart, {
          elo: game.botElo,
          style: selectedBot.style,
          movetimeMs: game.kind === 'time_trouble' ? 350 : 600,
        });
      } catch {
        // fall back below
      }
      if (liveGameRef.current?.id !== game.id || finishingRef.current || chessRef.current.fen() !== fenAtStart) return;
      let mv = tryApplyUci(chessRef.current, res.uci);
      if (!mv) {
        const legal = chessRef.current.moves({ verbose: true });
        if (!legal.length) return;
        const pick = legal[Math.floor(Math.random() * legal.length)];
        mv = tryApplyUci(chessRef.current, `${pick.from}${pick.to}${pick.promotion ?? ''}`);
      }
      if (!mv) return;

      const prev = clocksRef.current;
      const nextClocks = { ...prev, [bColor]: prev[bColor] + game.timeControl.incSec * 1000 };
      setClocks(nextClocks);
      setFen(chessRef.current.fen());
      setLastMove({ from: mv.from, to: mv.to });
      const { pack, vol } = soundFor();
      audioVfx.playMoveResult(pack, vol, mv, chessRef.current);
      const upd = { ...game, pgn: chessRef.current.pgn(), fen: chessRef.current.fen(), clocksMs: nextClocks, lastMoveTs: Date.now() };
      setLive(upd);
      await db.games.put(upd);

      const over = resultFromBoard();
      if (over) await finishLiveGame(over.result, over.termination);
    } finally {
      botBusyRef.current = false;
      setBotThinking(false);
    }
  };

  // Watchdog: make the bot move whenever it is its turn and it is idle
  useEffect(() => {
    if (!liveGame || liveGame.status !== 'in_progress' || botThinking) return;
    const bColor = liveGame.playerColor === 'w' ? 'b' : 'w';
    if (chessRef.current.turn() !== bColor || chessRef.current.isGameOver()) return;
    const t = setTimeout(() => {
      void botPlayTurn();
    }, 180);
    return () => clearTimeout(t);
  }, [liveGame?.id, liveGame?.status, fen, botThinking]);

  const finishLiveGame = async (result: '1-0' | '0-1' | '1/2-1/2', termination: string) => {
    const game = liveGameRef.current;
    if (!game || !profile || game.status === 'completed' || finishingRef.current) return;
    finishingRef.current = true;
    const completed: GameRecord = {
      ...game,
      pgn: chessRef.current.pgn(),
      fen: chessRef.current.fen(),
      clocksMs: clocksRef.current,
      status: 'completed',
      result,
      termination,
    };
    await db.games.put(completed);
    setLive(null);
    setReviewedGame(completed);
    // Show the post-game review in the spar tab for both spar and time-trouble games
    setTab('spar');

    const won =
      (completed.playerColor === 'w' && result === '1-0') ||
      (completed.playerColor === 'b' && result === '0-1');
    const lost =
      (completed.playerColor === 'w' && result === '0-1') ||
      (completed.playerColor === 'b' && result === '1-0');
    const { pack, vol } = soundFor();
    audioVfx.playGameEnd(pack, vol, won ? 'win' : lost ? 'loss' : 'draw');

    await grantRewards({
      coins: won ? 35 : 15,
      xp: won ? 85 : 35,
      reason: `Партия Арены (${completed.kind}) vs ${selectedBot.name}`,
      sourceRef: completed.id,
    });
    await updateQuestProgress('games_played', 1);
    await incrementAchievementProgress('ach-spar-1', 1);
    if (won) {
      await incrementAchievementProgress('ach-spar-win5', 1);
      if (completed.kind === 'time_trouble') await incrementAchievementProgress('ach-tt-5', 1);
    }
  };

  const handleSparMove = (from: string, to: string, promo?: 'q' | 'r' | 'b' | 'n') => {
    const game = liveGameRef.current;
    if (!game || finishingRef.current || botBusyRef.current || chessRef.current.turn() !== game.playerColor) return false;
    const mv = tryApplyUci(chessRef.current, `${from}${to}${promo ?? ''}`);
    if (!mv) return false;
    const prev = clocksRef.current;
    const nextClocks = {
      ...prev,
      [game.playerColor]: prev[game.playerColor] + game.timeControl.incSec * 1000,
    };
    setClocks(nextClocks);
    setFen(chessRef.current.fen());
    setLastMove({ from: mv.from, to: mv.to });
    const { pack, vol } = soundFor();
    audioVfx.playMoveResult(pack, vol, mv, chessRef.current);

    const upd = { ...game, pgn: chessRef.current.pgn(), fen: chessRef.current.fen(), clocksMs: nextClocks, lastMoveTs: Date.now() };
    setLive(upd);
    void db.games.put(upd);

    const over = resultFromBoard();
    if (over) void finishLiveGame(over.result, over.termination);
    return true;
  };

  const handleAnalyzeGame = async (g: GameRecord) => {
    if (!g.pgn) return;
    setAnalyzing(true);
    try {
      const analysis = await analyzeCompletedGame({
        pgn: g.pgn,
        playerColor: g.playerColor,
        ecoList,
        depth: 12,
      });
      const updated = { ...g, analysis };
      await db.games.put(updated);
      setReviewedGame(updated);
      await incrementAchievementProgress('ach-analysis-10', 1);

      for (const crit of analysis.criticalPositions.slice(0, 2)) {
        if (crit.bestMoveUci) {
          const card: SpacedRepetitionCard = {
            id: `srs-spar-${g.id}-${crit.ply}`,
            userId: profile!.id,
            puzzleId: `spar-${g.id}-${crit.ply}`,
            fen: crit.fenBefore,
            moves: [crit.bestMoveUci],
            themes: crit.motifs.length ? crit.motifs : ['middlegame'],
            rating: 1800,
            origin: 'spar',
            note: `Спарринг (ход ${Math.ceil(crit.ply / 2)}): вместо ${crit.moveSan} сильнее ${crit.bestMoveSan}`,
            intervalIndex: 0,
            nextReviewAt: Date.now(),
            lapses: 1,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          await db.srsCards.put(card);
        }
      }
      pushToast({ title: 'Разбор партии завершён!', subtitle: `ACPL: ${analysis.acplOverall} · Дебют: ${analysis.openingName}`, kind: 'info' });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleGmGuessMove = async (from: string, to: string, promo?: 'q' | 'r' | 'b' | 'n') => {
    const game = GM_GUESS_GAMES[gmIdx];
    const c = new Chess(gmFen);
    const mv = c.move({ from, to, promotion: promo });
    if (!mv) return false;
    const uci = `${mv.from}${mv.to}${mv.promotion || ''}`;
    const targetMove = game.moves[gmMoveCursor];
    const exactMatch = uci === targetMove;

    const noteIdx = Math.floor(gmMoveCursor / 2);
    const pts = exactMatch ? 100 : 55;
    setGmScoreSum((s) => s + pts);
    setGmFeedback(
      exactMatch
        ? `Точно как чемпион! (+100 очков) ${game.notes[noteIdx] ?? ''}`
        : `Гроссмейстер выбрал ${targetMove}. ${game.notes[noteIdx] ?? ''}`
    );

    // Advance board with actual master move & reply
    const nextC = new Chess(gmFen);
    nextC.move({ from: targetMove.slice(0, 2), to: targetMove.slice(2, 4), promotion: targetMove[4] });
    const nextCursor = gmMoveCursor + 1;
    if (nextCursor < game.moves.length) {
      const opp = game.moves[nextCursor];
      nextC.move({ from: opp.slice(0, 2), to: opp.slice(2, 4), promotion: opp[4] });
      setGmMoveCursor(nextCursor + 1);
      setGmFen(nextC.fen());
    } else {
      setGmFen(nextC.fen());
      await grantRewards({ coins: 35, xp: 80, reason: `Угадай ход гроссмейстера: ${game.title}` });
      await unlockAchievement('ach-gm-guess-1');
    }
    return true;
  };

  const handleImportExternal = async () => {
    if (!profile) return;
    setLoadingImports(true);
    try {
      const list = await fetchRecentExternalGames(profile.chessComNick, profile.lichessNick, 12);
      setImportedGames(list);
      await unlockAchievement('ach-imported-5');
      pushToast({ title: `Загружено партий: ${list.length}`, kind: 'info' });
    } finally {
      setLoadingImports(false);
    }
  };

  const handleAnalyzeImported = async (imp: ImportedGamePreview) => {
    if (!profile) return;
    setAnalyzing(true);
    try {
      const analysis = await analyzeCompletedGame({
        pgn: imp.pgn,
        playerColor: imp.playerColor,
        ecoList,
        depth: 11,
      });
      const rec: GameRecord = {
        id: imp.id,
        userId: profile.id,
        kind: 'imported',
        botId: imp.platform,
        botElo: profile.startRating,
        playerColor: imp.playerColor,
        timeControl: { label: imp.timeClass, baseSec: 600, incSec: 0 },
        pgn: imp.pgn,
        fen: new Chess().fen(),
        clocksMs: { w: 0, b: 0 },
        lastMoveTs: imp.playedAt,
        status: 'completed',
        result: imp.result as '1-0' | '0-1' | '1/2-1/2',
        analysis,
        ts: imp.playedAt,
      };
      await db.games.put(rec);
      setReviewedGame(rec);
      setTab('spar');
      await incrementAchievementProgress('ach-opening-lab', 1);
      if (analysis.criticalPositions[0]) {
        setOpeningQuizPos({
          fen: analysis.criticalPositions[0].fenBefore,
          eco: analysis.openingName,
          hint: `В партии допущена ошибка (${analysis.criticalPositions[0].moveSan}). Сильнее было ${analysis.criticalPositions[0].bestMoveSan}.`,
        });
      }
      pushToast({
        title: `Разобрана партия (${imp.openingName})`,
        subtitle: `ACPL ${analysis.acplOverall} · Зевков: ${analysis.blunders}`,
        kind: 'reward',
      });
    } finally {
      setAnalyzing(false);
    }
  };

  if (!profile) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="cq-section-head">
        <div>
          <span className="cq-badge cq-badge-accent">Спарринг и Прорыв 1500 → 1800+</span>
          <h1 className="cq-title-xl" style={{ marginTop: 6 }}>Боевая Арена</h1>
        </div>
      </div>

      <div className="cq-tabs">
        <button type="button" className={`cq-tab ${tab === 'spar' ? 'active' : ''}`} onClick={() => setTab('spar')}>
          <Swords size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Спарринг с ботами
        </button>
        <button type="button" className={`cq-tab ${tab === 'time_trouble' ? 'active' : ''}`} onClick={() => setTab('time_trouble')}>
          <Timer size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Цейтнот-Арена 30с
        </button>
        <button type="button" className={`cq-tab ${tab === 'gm_guess' ? 'active' : ''}`} onClick={() => setTab('gm_guess')}>
          <Brain size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Угадай ход ГМ
        </button>
        <button type="button" className={`cq-tab ${tab === 'opening_lab' ? 'active' : ''}`} onClick={() => setTab('opening_lab')}>
          <Zap size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Дебюты Atallum
        </button>
      </div>

      {/* Live Game Overlay across spar & time trouble */}
      {liveGame && (
        <div className="cq-board-workspace">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="cq-card" style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 700 }}>{selectedBot.name} ({liveGame.botElo}) {botThinking ? '· ходит...' : ''}</span>
              <span className="mono" style={{ fontWeight: 800, fontSize: '1.2rem' }}>
                {Math.floor(clocksMs[liveGame.playerColor === 'w' ? 'b' : 'w'] / 60000)}:
                {String(Math.floor((clocksMs[liveGame.playerColor === 'w' ? 'b' : 'w'] % 60000) / 1000)).padStart(2, '0')}
              </span>
            </div>

            <ChessBoard2D
              fen={fen}
              orientation={liveGame.playerColor}
              interactive={!botThinking && chessRef.current.turn() === liveGame.playerColor}
              pieceSet={profile.settings.pieceSet}
              moveEffect={profile.settings.moveEffect}
              showCoordinates={profile.settings.showCoordinates}
              lastMove={lastMove}
              onMoveAttempt={handleSparMove}
            />

            <div className="cq-card" style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderColor: 'var(--accent-primary)' }}>
              <span style={{ fontWeight: 800 }}>{profile.displayName}</span>
              <span className="mono" style={{ fontWeight: 800, fontSize: '1.25rem', color: clocksMs[liveGame.playerColor] < 15000 ? 'var(--accent-danger)' : 'var(--accent-primary)' }}>
                {Math.floor(clocksMs[liveGame.playerColor] / 60000)}:
                {String(Math.floor((clocksMs[liveGame.playerColor] % 60000) / 1000)).padStart(2, '0')}
              </span>
            </div>
          </div>

          <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <img src={`${base}${selectedBot.portrait}`} alt={selectedBot.name} style={{ width: 54, height: 54, borderRadius: 12, objectFit: 'cover' }} />
              <div>
                <div style={{ fontWeight: 800 }}>{selectedBot.name}</div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{selectedBot.title}</div>
              </div>
            </div>
            {botTaunt && (
              <div className="cq-card" style={{ background: 'var(--bg-surface-2)', fontStyle: 'italic', fontSize: '0.86rem' }}>
                «{botTaunt}»
              </div>
            )}
            <div style={{ fontSize: '0.82rem', color: 'var(--accent-gold)' }}>
              Уязвимость соперника: {selectedBot.weaknessHint}
            </div>
            <button
              type="button"
              className="cq-btn cq-btn-danger cq-btn-sm"
              onClick={() => {
                if (window.confirm('Сдаться и перейти к разбору?')) {
                  void finishLiveGame(liveGame.playerColor === 'w' ? '0-1' : '1-0', 'Сдача');
                }
              }}
            >
              <Flag size={14} /> Сдаться и перейти к разбору
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: SPARRING */}
      {!liveGame && tab === 'spar' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="cq-grid-3">
            {SPAR_BOTS.map((bot) => {
              const active = selectedBot.id === bot.id;
              return (
                <div
                  key={bot.id}
                  className="cq-card cq-card-interactive"
                  style={{
                    cursor: 'pointer',
                    borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                    background: active ? 'var(--bg-surface-2)' : 'var(--bg-surface-1)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                  onClick={() => {
                    setSelectedBot(bot);
                    setBotElo(bot.defaultElo);
                  }}
                >
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                    <img src={`${base}${bot.portrait}`} alt={bot.name} style={{ width: 52, height: 52, borderRadius: 12, objectFit: 'cover' }} />
                    <div>
                      <div style={{ fontWeight: 800 }}>{bot.name}</div>
                      <span className="cq-badge mono">{bot.defaultElo} Elo</span>
                    </div>
                  </div>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{bot.title}</p>
                </div>
              );
            })}
          </div>

          <div className="cq-card-elevated" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, alignItems: 'end' }}>
            <div>
              <label style={{ fontSize: '0.78rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>Контроль времени</label>
              <select className="cq-select" value={tcIdx} onChange={(e) => setTcIdx(Number(e.target.value))}>
                {TIME_CONTROLS.map((tc, idx) => (
                  <option key={tc.label} value={idx}>{tc.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ fontSize: '0.78rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>Сила бота (Elo: {botElo})</label>
              <input type="range" min={1100} max={2200} step={25} value={botElo} onChange={(e) => setBotElo(Number(e.target.value))} style={{ width: '100%' }} />
            </div>
            <div>
              <label style={{ fontSize: '0.78rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>Цвет</label>
              <select className="cq-select" value={playerColor} onChange={(e) => setPlayerColor(e.target.value as 'w' | 'b')}>
                <option value="w">Белые</option>
                <option value="b">Чёрные</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize: '0.78rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>Стартовая позиция</label>
              <select className="cq-select" value={startPosId} onChange={(e) => setStartPosId(e.target.value)}>
                {START_POSITIONS.map((sp) => (
                  <option key={sp.id} value={sp.id}>{sp.label}</option>
                ))}
              </select>
            </div>
            <button type="button" className="cq-btn cq-btn-primary" onClick={() => startSparGame()}>
              <Play size={16} /> Начать спарринг
            </button>
          </div>

          {/* Post-game Evaluation & Review */}
          {reviewedGame && (
            <div className="cq-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3 className="cq-title-md">Итог партии: {reviewedGame.result} ({reviewedGame.termination})</h3>
                  {reviewedGame.analysis && (
                    <p className="cq-muted">
                      ACPL: <strong>{reviewedGame.analysis.acplOverall}</strong> · Неточности: {reviewedGame.analysis.inaccuracies} ·
                      Ошибки: {reviewedGame.analysis.mistakes} · Зевки: {reviewedGame.analysis.blunders}
                    </p>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {!reviewedGame.analysis && (
                    <button type="button" className="cq-btn cq-btn-primary cq-btn-sm" disabled={analyzing} onClick={() => handleAnalyzeGame(reviewedGame)}>
                      {analyzing ? 'Анализирую...' : 'Разобрать в Stockfish'}
                    </button>
                  )}
                  <button type="button" className="cq-btn cq-btn-sm" onClick={() => startSparGame()}>
                    <RotateCcw size={14} /> Реванш
                  </button>
                </div>
              </div>

              {reviewedGame.analysis && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: 4 }}>График оценки позиции по ходам</div>
                  <svg viewBox="0 0 400 70" style={{ width: '100%', maxHeight: 70, background: 'var(--bg-surface-2)', borderRadius: 8 }}>
                    <line x1="0" y1="35" x2="400" y2="35" stroke="var(--border-strong)" strokeDasharray="3 3" />
                    <polyline
                      fill="none"
                      stroke="var(--accent-primary)"
                      strokeWidth="2"
                      points={reviewedGame.analysis.evalSeries
                        .map((cp, i, arr) => {
                          const x = (i / Math.max(1, arr.length - 1)) * 400;
                          const clamped = Math.max(-500, Math.min(500, cp));
                          const y = 35 - (clamped / 500) * 30;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ')}
                    />
                  </svg>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TIME TROUBLE ARENA (30s + 1s) */}
      {!liveGame && tab === 'time_trouble' && (
        <div className="cq-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <span className="cq-badge cq-badge-gold">Закрытие разрыва Rapid 1545 ↔ Blitz 1385</span>
            <h3 className="cq-title-md" style={{ marginTop: 6 }}>Цейтнот-Арена & Анти-Зевок (30 секунд + 1с)</h3>
            <p className="cq-muted">
              Главная причина просадки в блице — потери перевеса при малом времени. Разыграй острые позиции под реальный 30-секундный таймер!
            </p>
          </div>
          <div className="cq-grid-3">
            {TIME_TROUBLE_DRILLS.map((drill) => (
              <div key={drill.id} className="cq-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: '0.94rem' }}>{drill.title}</div>
                  <p className="cq-muted" style={{ fontSize: '0.82rem', marginTop: 4 }}>{drill.goal}</p>
                </div>
                <button
                  type="button"
                  className="cq-btn cq-btn-primary cq-btn-sm"
                  onClick={() =>
                    startSparGame({
                      fen: drill.fen,
                      color: drill.playerColor,
                      baseSec: 30,
                      incSec: 1,
                      kind: 'time_trouble',
                    })
                  }
                >
                  <Timer size={14} /> Запустить (30с+1)
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: GUESS THE GM MOVE */}
      {tab === 'gm_guess' && (
        <div className="cq-board-workspace">
          <ChessBoard2D
            fen={gmFen}
            orientation="w"
            pieceSet={profile.settings.pieceSet}
            onMoveAttempt={handleGmGuessMove}
          />
          <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <span className="cq-badge cq-badge-accent">Позиционное понимание без форсажа</span>
            <h3 className="cq-title-md">{GM_GUESS_GAMES[gmIdx].title}</h3>
            <div className="mono" style={{ fontWeight: 800, color: 'var(--accent-gold)' }}>
              Счёт близости к гроссмейстеру: {gmScoreSum} очков
            </div>
            {gmFeedback && (
              <div className="cq-card" style={{ background: 'var(--bg-surface-2)', fontSize: '0.88rem' }}>{gmFeedback}</div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {GM_GUESS_GAMES.map((g, i) => (
                <button
                  key={g.id}
                  type="button"
                  className={`cq-btn cq-btn-sm ${i === gmIdx ? 'cq-btn-primary' : ''}`}
                  onClick={() => {
                    setGmIdx(i);
                    setGmMoveCursor(0);
                    setGmScoreSum(0);
                    setGmFeedback(null);
                    setGmFen(g.fen);
                  }}
                >
                  Партия {i + 1}
                </button>
              ))}
              <button type="button" className="cq-btn cq-btn-sm" onClick={() => openCurator(gmFen, GM_GUESS_GAMES[gmIdx].title)}>
                <Sparkles size={14} /> Спросить куратора
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ATALLUM OPENING LAB & IMPORT */}
      {tab === 'opening_lab' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="cq-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 className="cq-title-md">Дебютная лаборатория и Импорт {profile.chessComNick}</h3>
              <p className="cq-muted">Загружаем реальные последние партии с Chess.com и Lichess, находим ранние ошибки и добавляем их в повторение.</p>
            </div>
            <button type="button" className="cq-btn cq-btn-primary" disabled={loadingImports} onClick={handleImportExternal}>
              <Download size={16} /> {loadingImports ? 'Загрузка API...' : `Импортировать партии ${profile.chessComNick}`}
            </button>
          </div>

          {importedGames.length > 0 && (
            <div className="cq-grid-2">
              {importedGames.map((g) => (
                <div key={g.id} className="cq-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <span className="cq-badge">{g.platform} · {g.timeClass}</span>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', marginTop: 4 }}>
                      {g.white} vs {g.black} ({g.result})
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{g.openingName}</div>
                  </div>
                  <button
                    type="button"
                    className="cq-btn cq-btn-sm cq-btn-primary"
                    disabled={analyzing}
                    onClick={() => handleAnalyzeImported(g)}
                  >
                    <RefreshCw size={13} /> Разобрать
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Custom PGN Importer */}
          <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h4 className="cq-title-md">Импорт своего PGN для разбора дебюта</h4>
            <textarea
              className="cq-input mono"
              rows={3}
              value={customPgn}
              onChange={(e) => setCustomPgn(e.target.value)}
              placeholder="1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 ..."
            />
            <div>
              <button
                type="button"
                className="cq-btn cq-btn-sm"
                onClick={() => {
                  try {
                    const c = new Chess();
                    c.loadPgn(customPgn);
                    const moves = c.history({ verbose: true }).map((m) => `${m.from}${m.to}${m.promotion || ''}`);
                    const eco = matchOpeningFromEco(moves, ecoList);
                    pushToast({ title: `Определён дебют: ${eco.name}`, subtitle: `Теория до полухода ${eco.exitPly}`, kind: 'info' });
                  } catch {
                    pushToast({ title: 'Некорректный PGN', kind: 'error' });
                  }
                }}
              >
                Определить дебют (ECO)
              </button>
            </div>
          </div>

          {openingQuizPos && (
            <div className="cq-card">
              <div style={{ fontWeight: 700, marginBottom: 6 }}>{openingQuizPos.eco}</div>
              <p className="cq-muted">{openingQuizPos.hint}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
