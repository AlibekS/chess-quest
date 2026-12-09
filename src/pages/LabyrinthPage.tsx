import React, { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { judgeBoardMove } from '../modules/puzzles/puzzleJudge';
import { tryApplyUci } from '../workers/stockfishClient';
import { useLiveQuery } from 'dexie-react-hooks';
import { Compass, Flame, Heart, Key, Shield, Sparkles, Swords, Trophy } from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import type { LabyrinthNode, LabyrinthRun, Puzzle } from '../types/models';
import {
  createNewLabyrinthRun,
  generateLabyrinthFloor,
  LABYRINTH_RELICS,
} from '../modules/labyrinth/LabyrinthGenerator';
import { puzzleRepo } from '../modules/puzzles/PuzzleRepository';
import { ChessBoard2D } from '../components/board/ChessBoard2D';
import { audioVfx } from '../services/audioVfxService';

export const LabyrinthPage: React.FC = () => {
  const {
    profile,
    updateProfilePatch,
    grantRewards,
    pushToast,
    incrementAchievementProgress,
    unlockAchievement,
    updateQuestProgress,
  } = useAppStore();

  const [activeRoom, setActiveRoom] = useState<LabyrinthNode | null>(null);
  const [roomPuzzle, setRoomPuzzle] = useState<Puzzle | null>(null);
  const [roomFen, setRoomFen] = useState('');
  const [roomCursor, setRoomCursor] = useState(1);
  const chessRef = useRef(new Chess());

  // Mini-game states
  const [coordTargets, setCoordTargets] = useState<string[]>([]);
  const [coordIdx, setCoordIdx] = useState(0);
  const [knightTargetSq, setKnightTargetSq] = useState('e5');
  const [knightMovesLeft, setKnightMovesLeft] = useState(4);
  const [xrayHintSq, setXrayHintSq] = useState<string | null>(null);
  const [shieldUsedFloor, setShieldUsedFloor] = useState(false);

  const activeRun = useLiveQuery(
    () =>
      profile
        ? db.labyrinthRuns
            .where('userId')
            .equals(profile.id)
            .filter((r) => r.status === 'active')
            .reverse()
            .first()
        : undefined,
    [profile?.id]
  );

  const startFreshRun = async () => {
    if (!profile) return;
    const run = createNewLabyrinthRun(profile.id);
    await db.labyrinthRuns.put(run);
    await unlockAchievement('ach-lab-enter');
    setActiveRoom(null);
    setShieldUsedFloor(false);
    pushToast({ title: `Новый забег в Лабиринт (Seed #${run.seed})`, subtitle: 'Вход всегда свободный!', kind: 'info' });
  };

  const enterNode = async (node: LabyrinthNode) => {
    if (!activeRun || !profile) return;
    if (node.requiresKey) {
      if (profile.labyrinthKeys <= 0) {
        pushToast({ title: 'Нужен Золотой ключ!', subtitle: 'Ключи даются за уроки и продаются в Магазине. Можно пройти по соседнему коридору!', kind: 'error' });
        return;
      }
      await updateProfilePatch({ labyrinthKeys: profile.labyrinthKeys - 1 });
      await incrementAchievementProgress('ach-lab-treasure', 1);
    }

    setActiveRoom(node);
    setXrayHintSq(null);

    if (node.type === 'campfire') {
      const hasWarm = activeRun.relics.some((r) => r.effectType === 'heal_campfire');
      const healed = Math.min(activeRun.maxHp, activeRun.hp + (hasWarm ? 2 : 1));
      await markNodeCleared(node, { hp: healed, goldAdd: node.rewardCoins });
      pushToast({ title: 'Отдых у костра', subtitle: `Восстановлено ОЗ (${healed}/${activeRun.maxHp})`, kind: 'reward' });
      return;
    }

    if (node.type === 'treasure') {
      const newRelic = LABYRINTH_RELICS.find((r) => !activeRun.relics.some((ar) => ar.id === r.id));
      const updatedRelics = newRelic ? [...activeRun.relics, newRelic] : activeRun.relics;
      await incrementAchievementProgress('ach-lab-relic5', newRelic ? 1 : 0);
      await markNodeCleared(node, { relics: updatedRelics, goldAdd: node.rewardCoins });
      pushToast({
        title: newRelic ? `Найдена реликвия: ${newRelic.name}!` : 'Золотой сундук!',
        subtitle: `+${node.rewardCoins} Знаний`,
        kind: 'achievement',
      });
      return;
    }

    if (node.type === 'merchant') {
      return; // Interactive merchant UI below
    }

    if (node.type === 'minigame_coords') {
      const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
      const ranks = ['1', '2', '3', '4', '5', '6', '7', '8'];
      const list = Array.from({ length: 6 }, () => `${files[Math.floor(Math.random() * 8)]}${ranks[Math.floor(Math.random() * 8)]}`);
      setCoordTargets(list);
      setCoordIdx(0);
      setRoomFen('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
      return;
    }

    if (node.type === 'minigame_knight') {
      const fen = '7k/8/8/8/8/8/1N6/K7 w - - 0 1';
      chessRef.current = new Chess(fen);
      setRoomFen(fen);
      setKnightTargetSq('f6');
      setKnightMovesLeft(4);
      return;
    }

    if (node.type === 'minigame_pawns') {
      const fen = '8/2p2p2/8/4p3/8/8/3Q4/4K2k w - - 0 1';
      chessRef.current = new Chess(fen);
      setRoomFen(fen);
      return;
    }

    // Tactical / Endgame / Boss / Trap / Blindfold puzzle room
    const baseRating = profile.startRating + (profile.settings.lichessOffset ?? 290) + (activeRun.floor - 1) * 80;
    const themeFilter =
      node.type === 'endgame'
        ? ['rookEndgame', 'pawnEndgame', 'endgame']
        : node.type === 'boss'
          ? ['long', 'sacrifice', 'exposedKing']
          : undefined;
    const p = await puzzleRepo.getNextPuzzle({ targetLichessRating: baseRating, themes: themeFilter });
    const c = new Chess(p.fen);
    if (p.moves[0]) c.move({ from: p.moves[0].slice(0, 2), to: p.moves[0].slice(2, 4), promotion: p.moves[0][4] });
    chessRef.current = c;
    setRoomPuzzle(p);
    setRoomFen(c.fen());
    setRoomCursor(1);
  };

  const markNodeCleared = async (
    node: LabyrinthNode,
    opts: { hp?: number; relics?: LabyrinthRun['relics']; goldAdd?: number } = {}
  ) => {
    if (!activeRun || !profile) return;
    const coinMult = activeRun.relics.some((r) => r.effectType === 'double_coins') ? 1.5 : 1;
    const coinsAward = Math.round((opts.goldAdd ?? node.rewardCoins) * coinMult);

    if (coinsAward > 0) {
      await grantRewards({ coins: coinsAward, xp: 40, reason: `Лабиринт: ${node.title}`, sourceRef: node.id });
    }
    await updateQuestProgress('labyrinth_rooms', 1);
    await incrementAchievementProgress('ach-lab-rooms20', 1);

    if (node.type === 'boss') {
      await incrementAchievementProgress('ach-lab-floor1', 1);
      if (activeRun.floor >= 3) {
        await db.labyrinthRuns.put({ ...activeRun, status: 'victory', updatedAt: Date.now() });
        await unlockAchievement('ach-lab-clear');
        setActiveRoom(null);
        pushToast({ title: 'ЛАБИРИНТ ПРОЙДЕН!', subtitle: 'Все 3 этажа покорены! +120 Знаний бонус', kind: 'achievement' });
        await grantRewards({ coins: 120, xp: 250, reason: 'Победа в 3-этажном Лабиринте' });
        return;
      }
      // Advance to next floor
      const nextFloor = activeRun.floor + 1;
      const nextNodes = generateLabyrinthFloor(activeRun.seed, nextFloor);
      setShieldUsedFloor(false);
      await db.labyrinthRuns.put({
        ...activeRun,
        floor: nextFloor,
        hp: opts.hp ?? activeRun.hp,
        relics: opts.relics ?? activeRun.relics,
        goldRun: activeRun.goldRun + coinsAward,
        currentNodeId: nextNodes[0].id,
        nodes: nextNodes,
        updatedAt: Date.now(),
      });
      setActiveRoom(null);
      pushToast({ title: `Этаж ${nextFloor} открыт!`, kind: 'reward' });
      return;
    }

    const updatedNodes = activeRun.nodes.map((n) => {
      if (n.id === node.id) return { ...n, cleared: true, revealed: true };
      if (node.nextIds.includes(n.id)) return { ...n, revealed: true };
      return n;
    });

    await db.labyrinthRuns.put({
      ...activeRun,
      hp: opts.hp ?? activeRun.hp,
      relics: opts.relics ?? activeRun.relics,
      goldRun: activeRun.goldRun + coinsAward,
      currentNodeId: node.id,
      nodes: updatedNodes,
      updatedAt: Date.now(),
    });
    setActiveRoom(null);
  };

  const handleRoomDamage = async () => {
    if (!activeRun || !activeRoom) return;
    if (!shieldUsedFloor && activeRun.relics.some((r) => r.effectType === 'shield_error')) {
      setShieldUsedFloor(true);
      pushToast({ title: 'Щит Каиссы спас ОЗ!', subtitle: 'Реликвия поглотила первую ошибку на этаже.', kind: 'info' });
      return;
    }
    const nextHp = activeRun.hp - 1;
    if (nextHp <= 0) {
      await db.labyrinthRuns.put({ ...activeRun, hp: 0, status: 'defeat', updatedAt: Date.now() });
      setActiveRoom(null);
      pushToast({ title: 'Забег прерван', subtitle: 'Но вход в Лабиринт свободен — начни новый забег в любой момент!', kind: 'error' });
    } else {
      await db.labyrinthRuns.put({ ...activeRun, hp: nextHp, updatedAt: Date.now() });
      pushToast({ title: `Потеряно 1 ОЗ (осталось ${nextHp})`, kind: 'error' });
    }
  };

  const handleRoomMove = async (from: string, to: string, promo?: 'q' | 'r' | 'b' | 'n') => {
    if (!activeRoom || !profile) return false;
    const pack = profile.settings.soundPack;
    const vol = profile.settings.soundVolume;

    if (activeRoom.type === 'minigame_knight') {
      const mv = chessRef.current.move({ from, to });
      if (!mv) return false;
      // keep white's turn in minigame
      const parts = chessRef.current.fen().split(' ');
      parts[1] = 'w';
      parts[3] = '-';
      chessRef.current = new Chess(parts.join(' '));
      setRoomFen(chessRef.current.fen());
      audioVfx.playMove(pack, vol);

      if (to === knightTargetSq) {
        await unlockAchievement('ach-lab-knight');
        await markNodeCleared(activeRoom);
      } else if (knightMovesLeft <= 1) {
        await handleRoomDamage();
      } else {
        setKnightMovesLeft((n) => n - 1);
      }
      return true;
    }

    if (activeRoom.type === 'minigame_pawns') {
      const mv = chessRef.current.move({ from, to });
      if (!mv) return false;
      const parts = chessRef.current.fen().split(' ');
      parts[1] = 'w';
      parts[3] = '-';
      chessRef.current = new Chess(parts.join(' '));
      setRoomFen(chessRef.current.fen());
      audioVfx.playCapture(pack, vol);
      const remainingPawns = chessRef.current.board().flat().filter((p) => p && p.type === 'p').length;
      if (remainingPawns === 0) {
        await markNodeCleared(activeRoom);
      }
      return true;
    }

    if (!roomPuzzle) return false;
    const expected = roomPuzzle.moves[roomCursor];
    const judged = await judgeBoardMove(chessRef.current, from, to, promo, expected);
    if (!judged || chessRef.current.fen() !== judged.fenBefore) return false;
    if (judged.verdict !== 'wrong') {
      if (!tryApplyUci(chessRef.current, judged.uci)) return false;
      setRoomFen(chessRef.current.fen());
      audioVfx.playMove(pack, vol);
      const next = roomCursor + 1;
      if (next >= roomPuzzle.moves.length || judged.verdict !== 'correct') {
        audioVfx.playSuccess(pack, vol);
        setTimeout(() => markNodeCleared(activeRoom), 300);
      } else {
        setRoomCursor(next + 1);
        setTimeout(() => {
          const rep = roomPuzzle.moves[next];
          if (rep) {
            chessRef.current.move({ from: rep.slice(0, 2), to: rep.slice(2, 4), promotion: rep[4] });
            setRoomFen(chessRef.current.fen());
          }
        }, 220);
      }
      return true;
    }
    audioVfx.playError(pack, vol);
    await handleRoomDamage();
    return false;
  };

  // Puzzle rooms: solver = side not to move in the stored puzzle FEN; minigames are always White
  const labSolverColor: 'w' | 'b' = roomPuzzle && activeRoom && !activeRoom.type.startsWith('minigame')
    ? roomPuzzle.fen.split(' ')[1] === 'b' ? 'w' : 'b'
    : 'w';

  if (!profile) return null;

  const currentNode = activeRun?.nodes.find((n) => n.id === activeRun.currentNodeId);
  const availableNextIds = new Set(currentNode?.nextIds ?? []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="cq-section-head">
        <div>
          <span className="cq-badge cq-badge-accent">Roguelike · Свободный вход · Реликвии</span>
          <h1 className="cq-title-xl" style={{ marginTop: 6 }}>Шахматный лабиринт</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="cq-badge cq-badge-gold">
            <Key size={13} /> Ключи от сокровищниц: {profile.labyrinthKeys}
          </span>
          <button type="button" className="cq-btn cq-btn-primary cq-btn-sm" onClick={startFreshRun}>
            <Compass size={14} /> {activeRun ? 'Новый забег (сбросить seed)' : 'Начать забег'}
          </button>
        </div>
      </div>

      {!activeRun && (
        <div className="cq-card-elevated" style={{ textAlign: 'center', padding: 32, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <Compass size={42} color="var(--accent-primary)" />
          <h2 className="cq-title-md">Туман войны ждёт тебя</h2>
          <p className="cq-muted" style={{ maxWidth: 520 }}>
            Ветвящаяся карта из 3 этажей с тактическими реликвиями, мини-играми и стражами. Вход свободный — без замков и таймеров ожидания!
          </p>
          <button type="button" className="cq-btn cq-btn-primary" onClick={startFreshRun}>
            Войти в Лабиринт
          </button>
        </div>
      )}

      {activeRun && (
        <>
          {/* Run HUD */}
          <div className="cq-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="cq-badge cq-badge-accent mono">Этаж {activeRun.floor} / 3 (Seed #{activeRun.seed})</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 800, color: 'var(--accent-danger)' }}>
                <Heart size={16} fill="var(--accent-danger)" /> {activeRun.hp} / {activeRun.maxHp} ОЗ
              </span>
              <span className="mono" style={{ fontWeight: 800, color: 'var(--accent-gold)' }}>Золото забега: {activeRun.goldRun}</span>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {activeRun.relics.map((r) => (
                <span key={r.id} className="cq-badge" title={r.description}>
                  <Shield size={12} color="var(--accent-gold)" /> {r.name}
                </span>
              ))}
            </div>
          </div>

          {/* Active Room Encounter */}
          {activeRoom ? (
            <div className="cq-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <span className="cq-badge cq-badge-gold">{activeRoom.title}</span>
                  <p className="cq-muted" style={{ marginTop: 4 }}>{activeRoom.description}</p>
                </div>
                {activeRun.relics.some((r) => r.effectType === 'xray_hint') && roomPuzzle && (
                  <button
                    type="button"
                    className="cq-btn cq-btn-sm"
                    onClick={() => setXrayHintSq(roomPuzzle.moves[roomCursor]?.slice(0, 2) ?? null)}
                  >
                    <Sparkles size={14} /> Око рентгена
                  </button>
                )}
              </div>

              {activeRoom.type === 'merchant' ? (
                <div className="cq-grid-3">
                  <div className="cq-card">
                    <div style={{ fontWeight: 800 }}>Зелье восстановления (+1 ОЗ)</div>
                    <p className="cq-muted">Цена: 20 золота забега</p>
                    <button
                      type="button"
                      className="cq-btn cq-btn-sm cq-btn-primary"
                      style={{ marginTop: 8 }}
                      disabled={activeRun.goldRun < 20}
                      onClick={() => markNodeCleared(activeRoom, { hp: Math.min(activeRun.maxHp, activeRun.hp + 1) })}
                    >
                      Купить и пойти дальше
                    </button>
                  </div>
                  <div className="cq-card">
                    <div style={{ fontWeight: 800 }}>Случайная реликвия</div>
                    <p className="cq-muted">Цена: 30 золота забега</p>
                    <button
                      type="button"
                      className="cq-btn cq-btn-sm cq-btn-gold"
                      style={{ marginTop: 8 }}
                      disabled={activeRun.goldRun < 30}
                      onClick={() => {
                        const rel = LABYRINTH_RELICS[Math.floor(Math.random() * LABYRINTH_RELICS.length)];
                        markNodeCleared(activeRoom, { relics: [...activeRun.relics, rel] });
                      }}
                    >
                      Взять реликвию
                    </button>
                  </div>
                  <div className="cq-card">
                    <div style={{ fontWeight: 800 }}>Пройти мимо</div>
                    <button type="button" className="cq-btn cq-btn-sm" style={{ marginTop: 8 }} onClick={() => markNodeCleared(activeRoom)}>
                      Выйти к развилке
                    </button>
                  </div>
                </div>
              ) : activeRoom.type === 'minigame_coords' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="cq-card" style={{ textAlign: 'center', background: 'var(--bg-surface-2)' }}>
                    Кликни на доске клетку: <strong className="mono" style={{ fontSize: '1.6rem', color: 'var(--accent-primary)' }}>{coordTargets[coordIdx]}</strong> ({coordIdx + 1}/{coordTargets.length})
                  </div>
                  <div style={{ maxWidth: 420, margin: '0 auto', width: '100%' }}>
                    <div
                      className="chess-board-shell"
                      onClick={(e) => {
                        const sqEl = (e.target as HTMLElement).closest('[data-square]');
                        const sq = sqEl?.getAttribute('data-square');
                        if (!sq) return;
                        if (sq === coordTargets[coordIdx]) {
                          audioVfx.playSuccess(profile.settings.soundPack, profile.settings.soundVolume);
                          if (coordIdx + 1 >= coordTargets.length) {
                            unlockAchievement('ach-lab-coords');
                            markNodeCleared(activeRoom);
                          } else {
                            setCoordIdx((i) => i + 1);
                          }
                        } else {
                          audioVfx.playError(profile.settings.soundPack, profile.settings.soundVolume);
                          handleRoomDamage();
                        }
                      }}
                    >
                      <ChessBoard2D fen={roomFen} interactive={false} showCoordinates={false} pieceSet={profile.settings.pieceSet} />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="cq-board-workspace">
                  <ChessBoard2D
                    fen={roomFen}
                    orientation={labSolverColor}
                    movableColor={labSolverColor}
                    pieceSet={profile.settings.pieceSet}
                    highlightSquare={xrayHintSq || (activeRoom.type === 'minigame_knight' ? knightTargetSq : null)}
                    onMoveAttempt={handleRoomMove}
                  />
                  <div className="cq-card">
                    <h4 className="cq-title-md">Задание комнаты</h4>
                    <p className="cq-muted" style={{ marginTop: 6 }}>
                      {activeRoom.type === 'minigame_knight'
                        ? `Доберись белым конём до подсвеченного поля ${knightTargetSq}. Осталось ходов: ${knightMovesLeft}.`
                        : activeRoom.type === 'minigame_pawns'
                          ? 'Ферзь собирает все чёрные пешки на доске!'
                          : `Найди точное решение (ход ${roomFen.split(' ')[1] === 'b' ? 'чёрных' : 'белых'}). Награда: +${activeRoom.rewardCoins} Знаний.`}
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Dungeon Floor Map */
            <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3 className="cq-title-md">Карта этажа {activeRun.floor} (кликни по доступной комнате впереди)</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {Array.from({ length: 7 }, (_, r) => r).map((rowIdx) => {
                  const rowNodes = activeRun.nodes.filter((n) => n.row === rowIdx);
                  return (
                    <div key={rowIdx} style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
                      {rowNodes.map((node) => {
                        const isReachable = availableNextIds.has(node.id);
                        const isCurrent = node.id === activeRun.currentNodeId;
                        return (
                          <button
                            key={node.id}
                            type="button"
                            disabled={!isReachable}
                            onClick={() => enterNode(node)}
                            className="cq-card"
                            style={{
                              minWidth: 185,
                              padding: 12,
                              textAlign: 'left',
                              cursor: isReachable ? 'pointer' : 'default',
                              opacity: node.revealed || isReachable || node.cleared ? 1 : 0.42,
                              borderColor: isCurrent
                                ? 'var(--accent-emerald)'
                                : isReachable
                                  ? 'var(--accent-primary)'
                                  : 'var(--border-subtle)',
                              background: isReachable ? 'var(--bg-surface-2)' : 'var(--bg-surface-1)',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontWeight: 800, fontSize: '0.86rem' }}>
                                {node.type === 'boss' ? <Swords size={14} color="var(--accent-danger)" style={{ verticalAlign: '-2px', marginRight: 4 }} /> : null}
                                {node.revealed || node.cleared ? node.title : 'Туман войны ???'}
                              </span>
                              {node.cleared && <span className="cq-badge cq-badge-accent">✓</span>}
                              {node.requiresKey && !node.cleared && <Key size={13} color="var(--accent-gold)" />}
                            </div>
                            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: 3 }}>
                              {isReachable ? 'Нажми, чтобы войти →' : node.cleared ? 'Пройдено' : `Ряд ${rowIdx + 1}`}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
