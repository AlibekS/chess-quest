import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type { MoveEffectId, PieceSetId } from '../../types/models';
import { PieceSvg } from './PieceSvg';

export interface BoardArrow {
  from: string;
  to: string;
  color?: string;
}

/** Lichess-style user annotation brushes: RMB = green, Shift = red, Alt/Ctrl = blue, Shift+Alt = yellow */
const BRUSHES = {
  green: '#15781b',
  red: '#882020',
  blue: '#003088',
  yellow: '#e68f00',
} as const;

function brushFromEvent(e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): string {
  const alt = e.altKey || e.ctrlKey || e.metaKey;
  if (e.shiftKey && alt) return BRUSHES.yellow;
  if (e.shiftKey) return BRUSHES.red;
  if (alt) return BRUSHES.blue;
  return BRUSHES.green;
}

interface SquareMark {
  sq: string;
  color: string;
}

interface ChessBoard2DProps {
  fen: string;
  orientation?: 'w' | 'b';
  interactive?: boolean;
  pieceSet?: PieceSetId;
  moveEffect?: MoveEffectId;
  showCoordinates?: boolean;
  lastMove?: { from: string; to: string } | null;
  arrows?: BoardArrow[];
  blindfoldHidden?: boolean;
  highlightSquare?: string | null;
  hintSquares?: string[];
  allowDrawArrows?: boolean;
  /** Only pieces of this colour may be moved (e.g. the puzzle solver's side). Blocks moving the opponent's pieces while their reply is pending. */
  movableColor?: 'w' | 'b';
  onMoveAttempt?: (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => boolean | Promise<boolean>;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

function squareCenterPct(sq: string, orientation: 'w' | 'b'): { x: number; y: number } {
  const fileIdx = FILES.indexOf(sq[0]);
  const rankIdx = RANKS.indexOf(sq[1]);
  const col = orientation === 'w' ? fileIdx : 7 - fileIdx;
  const row = orientation === 'w' ? rankIdx : 7 - rankIdx;
  return {
    x: ((col + 0.5) / 8) * 100,
    y: ((row + 0.5) / 8) * 100,
  };
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

export const ChessBoard2D: React.FC<ChessBoard2DProps> = ({
  fen,
  orientation = 'w',
  interactive = true,
  pieceSet = 'tournament',
  moveEffect = 'sparks',
  showCoordinates = true,
  lastMove = null,
  arrows = [],
  blindfoldHidden = false,
  highlightSquare = null,
  hintSquares = [],
  allowDrawArrows = true,
  movableColor,
  onMoveAttempt,
}) => {
  const gridRef = useRef<HTMLDivElement>(null);
  const vfxCanvasRef = useRef<HTMLCanvasElement>(null);
  const particlesRef = useRef<Particle[]>([]);
  const shockwaveRef = useRef<{ x: number; y: number; r: number; alpha: number; color: string } | null>(null);

  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: string; to: string; color: 'w' | 'b' } | null>(null);
  const [userArrows, setUserArrows] = useState<BoardArrow[]>([]);
  const [userMarks, setUserMarks] = useState<SquareMark[]>([]);
  const [arrowDraft, setArrowDraft] = useState<{ from: string; to: string | null; color: string } | null>(null);
  const [touchArrowMode, setTouchArrowMode] = useState(false);
  // Was the square already selected before this pointerdown? (click again = deselect, like Lichess)
  const reselectRef = useRef<string | null>(null);
  const isCoarsePointer = useMemo(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches,
    []
  );
  const dragMovedRef = useRef(false);

  // Drag + iPhone 14 Touch Loupe state
  const [dragState, setDragState] = useState<{
    from: string;
    piece: { type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k'; color: 'w' | 'b' };
    clientX: number;
    clientY: number;
    hoverSquare: string | null;
    isTouch: boolean;
  } | null>(null);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const inCheck = chess.inCheck();
  const isMate = chess.isCheckmate();
  const turn = chess.turn();

  // Find king square in check/checkmate
  const checkKingSquare = useMemo(() => {
    if (!inCheck) return null;
    const b = chess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (p && p.type === 'k' && p.color === turn) {
          return `${FILES[c]}${RANKS[r]}`;
        }
      }
    }
    return null;
  }, [chess, inCheck, turn]);

  // Clear selection/user annotations when position changes
  useEffect(() => {
    setSelectedSquare(null);
    setUserArrows([]);
    setUserMarks([]);
    setArrowDraft(null);
    setPendingPromo(null);
  }, [fen]);

  // Drop selection if the board becomes non-interactive (e.g. opponent's turn)
  useEffect(() => {
    if (!interactive) {
      setSelectedSquare(null);
      setDragState(null);
    }
  }, [interactive]);

  const clearAnnotations = () => {
    setUserArrows((prev) => (prev.length ? [] : prev));
    setUserMarks((prev) => (prev.length ? [] : prev));
  };

  // Trigger particle/shockwave VFX when lastMove or checkmate updates
  useEffect(() => {
    if (!lastMove && !isMate) return;
    const canvas = vfxCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(240, Math.round(rect.width));
    canvas.height = Math.max(240, Math.round(rect.height));

    const targetSq = isMate && checkKingSquare ? checkKingSquare : lastMove?.to;
    if (!targetSq) return;

    const pct = squareCenterPct(targetSq, orientation);
    const cx = (pct.x / 100) * canvas.width;
    const cy = (pct.y / 100) * canvas.height;

    const colorPalette =
      moveEffect === 'frost-shatter'
        ? ['#6de0ff', '#bae9ff', '#ffffff']
        : moveEffect === 'neon-pulse'
          ? ['#14d9c4', '#72f5e6', '#ffffff']
          : moveEffect === 'royal-gold'
            ? ['#f5b041', '#ffe082', '#ffffff']
            : ['#f5b041', '#14d9c4', '#ff7b54'];

    const count = isMate ? 36 : 12;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const speed = (isMate ? 2.8 : 1.5) + Math.random() * 2.5;
      particlesRef.current.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0,
        maxLife: isMate ? 38 : 20,
        color: colorPalette[i % colorPalette.length],
        size: isMate ? 4.2 : 2.6,
      });
    }

    if (isMate || moveEffect === 'neon-pulse') {
      shockwaveRef.current = {
        x: cx,
        y: cy,
        r: 8,
        alpha: 0.9,
        color: isMate ? '#ff5c6c' : colorPalette[0],
      };
    }

    let rafId = 0;
    const tick = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (shockwaveRef.current) {
        const sw = shockwaveRef.current;
        ctx.save();
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
        ctx.strokeStyle = sw.color;
        ctx.globalAlpha = Math.max(0, sw.alpha);
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
        sw.r += 5.2;
        sw.alpha -= 0.045;
        if (sw.alpha <= 0) shockwaveRef.current = null;
      }

      const alive: Particle[] = [];
      for (const p of particlesRef.current) {
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.94;
        p.vy *= 0.94;
        p.life++;
        if (p.life < p.maxLife) {
          alive.push(p);
          const alpha = 1 - p.life / p.maxLife;
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      particlesRef.current = alive;
      if (alive.length > 0 || shockwaveRef.current) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [lastMove?.from, lastMove?.to, isMate, checkKingSquare, orientation, moveEffect]);

  const legalTargets = useMemo(() => {
    if (!selectedSquare) return new Set<string>();
    const moves = chess.moves({ square: selectedSquare as Square, verbose: true });
    return new Set(moves.map((m) => m.to));
  }, [chess, selectedSquare]);

  const tryExecuteMove = (from: string, to: string) => {
    if (!interactive || !onMoveAttempt || from === to) return false;
    if (movableColor && turn !== movableColor) return false;
    const moves = chess.moves({ square: from as Square, verbose: true });
    const matching = moves.filter((m) => m.to === to);
    if (matching.length === 0) return false;
    const needsPromo = matching.some((m) => Boolean(m.promotion));
    if (needsPromo) {
      const piece = chess.get(from as Square);
      setPendingPromo({ from, to, color: piece?.color ?? turn });
      return true;
    }
    onMoveAttempt(from, to);
    setSelectedSquare(null);
    return true;
  };

  const getSquareFromPoint = (clientX: number, clientY: number): string | null => {
    const el = gridRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return null;
    }
    const col = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
    const row = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
    const file = orientation === 'w' ? FILES[col] : FILES[7 - col];
    const rank = orientation === 'w' ? RANKS[row] : RANKS[7 - row];
    return `${file}${rank}`;
  };

  const handlePointerDown = (e: React.PointerEvent, sq: string) => {
    // Right click or touch arrow mode draws arrows / circles (Lichess style)
    if (allowDrawArrows && (e.button === 2 || (touchArrowMode && e.button === 0))) {
      e.preventDefault();
      setArrowDraft({ from: sq, to: sq, color: brushFromEvent(e) });
      return;
    }
    if (e.button !== 0) return;

    // Any left click on the board clears drawn arrows and circles, like on Lichess
    clearAnnotations();

    if (!interactive) return;

    const piece = chess.get(sq as Square);

    // If a piece is already selected and user taps a legal destination square
    if (selectedSquare && legalTargets.has(sq)) {
      tryExecuteMove(selectedSquare, sq);
      return;
    }

    if (piece && piece.color === turn && (!movableColor || piece.color === movableColor)) {
      reselectRef.current = selectedSquare === sq ? sq : null;
      dragMovedRef.current = false;
      setSelectedSquare(sq);
      const isTouch = e.pointerType === 'touch';
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      setDragState({
        from: sq,
        piece: { type: piece.type, color: piece.color },
        clientX: e.clientX,
        clientY: e.clientY,
        hoverSquare: sq,
        isTouch,
      });
    } else {
      setSelectedSquare(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (arrowDraft) {
      const over = getSquareFromPoint(e.clientX, e.clientY);
      if (over !== arrowDraft.to) setArrowDraft((prev) => (prev ? { ...prev, to: over } : prev));
      return;
    }
    if (!dragState) return;
    const hoverSquare = getSquareFromPoint(e.clientX, e.clientY);
    if (hoverSquare !== dragState.from) dragMovedRef.current = true;
    setDragState((prev) =>
      prev
        ? {
            ...prev,
            clientX: e.clientX,
            clientY: e.clientY,
            hoverSquare,
          }
        : null
    );
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (arrowDraft) {
      const draft = arrowDraft;
      setArrowDraft(null);
      const endSq = getSquareFromPoint(e.clientX, e.clientY);
      if (!endSq) return;
      if (endSq === draft.from) {
        // Single-square right click toggles a circle
        setUserMarks((prev) => {
          const existing = prev.find((m) => m.sq === endSq);
          const rest = prev.filter((m) => m.sq !== endSq);
          return existing && existing.color === draft.color ? rest : [...rest, { sq: endSq, color: draft.color }];
        });
      } else {
        setUserArrows((prev) => {
          const existing = prev.find((a) => a.from === draft.from && a.to === endSq);
          const rest = prev.filter((a) => !(a.from === draft.from && a.to === endSq));
          return existing && existing.color === draft.color ? rest : [...rest, { from: draft.from, to: endSq, color: draft.color }];
        });
      }
      return;
    }

    if (!dragState) return;
    const targetSq = getSquareFromPoint(e.clientX, e.clientY);
    if (targetSq && targetSq !== dragState.from) {
      tryExecuteMove(dragState.from, targetSq);
    } else if (!dragMovedRef.current && reselectRef.current === dragState.from) {
      // Clicked the already-selected piece again: deselect
      setSelectedSquare(null);
    }
    reselectRef.current = null;
    setDragState(null);
  };

  const displayRanks = orientation === 'w' ? RANKS : [...RANKS].reverse();
  const displayFiles = orientation === 'w' ? FILES : [...FILES].reverse();
  const draftArrow =
    arrowDraft && arrowDraft.to && arrowDraft.to !== arrowDraft.from
      ? [{ from: arrowDraft.from, to: arrowDraft.to, color: arrowDraft.color }]
      : [];
  const allArrows = [...arrows, ...userArrows, ...draftArrow];
  const allMarks =
    arrowDraft && arrowDraft.to === arrowDraft.from ? [...userMarks, { sq: arrowDraft.from, color: arrowDraft.color }] : userMarks;

  return (
    <div style={{ width: '100%' }}>
      <div
        className="chess-board-shell"
        onContextMenu={(e) => e.preventDefault()}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          setDragState(null);
          setArrowDraft(null);
        }}
      >
        <div className="chess-board-grid" ref={gridRef} data-testid="chess-board-grid">
          {displayRanks.map((rank, rIdx) =>
            displayFiles.map((file, cIdx) => {
              const sq = `${file}${rank}` as Square;
              const isLight = (FILES.indexOf(file) + RANKS.indexOf(rank)) % 2 === 0;
              const piece = chess.get(sq);
              const isSelected = selectedSquare === sq;
              const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
              const isLegal = legalTargets.has(sq);
              const isDragOrigin = dragState?.from === sq;
              const isDragHover = dragState?.hoverSquare === sq;
              const isKingCheck = checkKingSquare === sq;
              const isHinted = highlightSquare === sq || hintSquares.includes(sq);

              return (
                <div
                  key={sq}
                  data-square={sq}
                  className={`chess-square ${isLight ? 'light' : 'dark'} ${blindfoldHidden ? 'blindfold-hidden' : ''}`}
                  onPointerDown={(e) => handlePointerDown(e, sq)}
                  style={{
                    // Tint the square instead of replacing its colour: a translucent colour on its own
                    // was blended with the dark frame behind the grid and looked muddy/too dark.
                    backgroundImage: isSelected
                      ? 'linear-gradient(var(--board-selected), var(--board-selected))'
                      : isLast
                        ? 'linear-gradient(var(--board-last-move), var(--board-last-move))'
                        : undefined,
                    boxShadow: isDragHover && dragState && dragState.hoverSquare !== dragState.from ? 'inset 0 0 0 3px rgba(255, 255, 255, 0.65)' : undefined,
                  }}
                >
                  {isKingCheck && (
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        background: 'var(--board-check)',
                        pointerEvents: 'none',
                      }}
                    />
                  )}
                  {isHinted && (
                    <div
                      style={{
                        position: 'absolute',
                        inset: 3,
                        border: '3px solid var(--accent-gold)',
                        borderRadius: 6,
                        pointerEvents: 'none',
                      }}
                    />
                  )}

                  {piece && !isDragOrigin && (
                    <PieceSvg
                      type={piece.type}
                      color={piece.color}
                      pieceSet={pieceSet}
                      style={
                        isMate && isKingCheck
                          ? { transform: 'rotate(78deg) translateY(3px)', transition: 'transform 380ms ease' }
                          : undefined
                      }
                    />
                  )}

                  {/* Legal target dot or capture ring */}
                  {isLegal && !piece && (
                    <div
                      style={{
                        width: '28%',
                        height: '28%',
                        borderRadius: '50%',
                        background: 'var(--board-move-dest)',
                        pointerEvents: 'none',
                      }}
                    />
                  )}
                  {isLegal && piece && (
                    // Lichess-style capture marker: the square's corners are filled around the target piece.
                    // Must not be clipped to a circle: the gradient starts beyond the inscribed circle.
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        background: 'radial-gradient(transparent 0%, transparent 79%, var(--board-move-dest) 80%)',
                        pointerEvents: 'none',
                      }}
                    />
                  )}

                  {/* Coordinates */}
                  {showCoordinates && cIdx === 0 && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 2,
                        left: 3,
                        fontSize: '0.62rem',
                        fontWeight: 800,
                        opacity: 0.72,
                        color: isLight ? 'var(--board-dark)' : 'var(--board-light)',
                        pointerEvents: 'none',
                      }}
                    >
                      {rank}
                    </span>
                  )}
                  {showCoordinates && rIdx === 7 && (
                    <span
                      style={{
                        position: 'absolute',
                        bottom: 1,
                        right: 3,
                        fontSize: '0.62rem',
                        fontWeight: 800,
                        opacity: 0.72,
                        color: isLight ? 'var(--board-dark)' : 'var(--board-light)',
                        pointerEvents: 'none',
                      }}
                    >
                      {file}
                    </span>
                  )}
                </div>
              );
            })
          )}

          {/* Arrows & circles SVG layer */}
          {(allArrows.length > 0 || allMarks.length > 0) && (
            <svg
              viewBox="0 0 100 100"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
                zIndex: 8,
              }}
            >
              <defs>
                {Array.from(new Set(allArrows.map((a) => a.color ?? '#f5b041'))).map((c) => (
                  <marker
                    key={c}
                    id={`cq-arrow-${c.replace(/[^a-z0-9]/gi, '')}`}
                    markerWidth="4"
                    markerHeight="4"
                    refX="2.05"
                    refY="2"
                    orient="auto"
                  >
                    <path d="M0,0 V4 L3,2 Z" fill={c} />
                  </marker>
                ))}
              </defs>
              {allMarks.map((m) => {
                const c = squareCenterPct(m.sq, orientation);
                return (
                  <circle
                    key={`mark-${m.sq}`}
                    cx={c.x}
                    cy={c.y}
                    r={5.6}
                    fill="none"
                    stroke={m.color}
                    strokeWidth={0.9}
                    opacity={0.85}
                  />
                );
              })}
              {allArrows.map((a, idx) => {
                const color = a.color ?? '#f5b041';
                const start = squareCenterPct(a.from, orientation);
                const end = squareCenterPct(a.to, orientation);
                const dx = end.x - start.x;
                const dy = end.y - start.y;
                const len = Math.hypot(dx, dy) || 1;
                const ex = end.x - (dx / len) * 3.4;
                const ey = end.y - (dy / len) * 3.4;
                return (
                  <line
                    key={`${a.from}-${a.to}-${idx}`}
                    x1={start.x}
                    y1={start.y}
                    x2={ex}
                    y2={ey}
                    stroke={color}
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    markerEnd={`url(#cq-arrow-${color.replace(/[^a-z0-9]/gi, '')})`}
                    opacity={0.8}
                  />
                );
              })}
            </svg>
          )}

          {/* VFX Canvas Layer */}
          <canvas
            ref={vfxCanvasRef}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
              zIndex: 9,
            }}
          />
        </div>

        {/* Promotion Chooser */}
        {pendingPromo && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(6, 10, 18, 0.78)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 20,
              borderRadius: 'var(--radius-md)',
            }}
          >
            <div className="cq-card" style={{ display: 'flex', gap: 10, padding: 14 }}>
              {(['q', 'r', 'b', 'n'] as const).map((promo) => (
                <button
                  key={promo}
                  type="button"
                  className="cq-btn"
                  style={{ width: 60, height: 60, padding: 6 }}
                  onClick={() => {
                    onMoveAttempt?.(pendingPromo.from, pendingPromo.to, promo);
                    setPendingPromo(null);
                    setSelectedSquare(null);
                  }}
                >
                  <PieceSvg type={promo} color={pendingPromo.color} pieceSet={pieceSet} />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Floating dragged piece + iPhone 14 Touch Magnifier Loupe */}
      {dragState && (
        <div
          style={{
            position: 'fixed',
            left: dragState.clientX,
            top: dragState.clientY,
            transform: 'translate(-50%, -50%)',
            pointerEvents: 'none',
            zIndex: 100,
          }}
        >
          {dragState.isTouch && (
            <div
              style={{
                position: 'absolute',
                left: '50%',
                bottom: 58,
                transform: 'translateX(-50%)',
                width: 78,
                height: 78,
                borderRadius: '50%',
                background: 'var(--bg-surface-2)',
                border: '3px solid var(--accent-primary)',
                boxShadow: '0 10px 28px rgba(0,0,0,0.65)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <div style={{ width: 46, height: 46, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <PieceSvg type={dragState.piece.type} color={dragState.piece.color} pieceSet={pieceSet} />
              </div>
              <span className="mono" style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--accent-primary)' }}>
                {dragState.hoverSquare ?? '—'}
              </span>
            </div>
          )}
          <div style={{ width: 54, height: 54, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0.92 }}>
            <PieceSvg type={dragState.piece.type} color={dragState.piece.color} pieceSet={pieceSet} />
          </div>
        </div>
      )}

      {allowDrawArrows && isCoarsePointer && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, gap: 8 }}>
          <button
            type="button"
            className={`cq-btn cq-btn-sm ${touchArrowMode ? 'cq-btn-primary' : ''}`}
            onClick={() => setTouchArrowMode((v) => !v)}
          >
            {touchArrowMode ? 'Режим стрелок: ВКЛ' : 'Стрелки (для тача)'}
          </button>
          {touchArrowMode && (userArrows.length > 0 || userMarks.length > 0) && (
            <button type="button" className="cq-btn cq-btn-sm" onClick={clearAnnotations}>
              Очистить стрелки
            </button>
          )}
        </div>
      )}
    </div>
  );
};
