import React, { useState } from 'react';
import { Chess } from 'chess.js';
import { CheckCircle2, HelpCircle, RotateCcw } from 'lucide-react';
import type { InteractiveBoardStep } from '../../types/models';
import { ChessBoard2D } from '../board/ChessBoard2D';
import { useAppStore } from '../../store/useAppStore';
import { audioVfx } from '../../services/audioVfxService';

interface InteractiveLessonBoardProps {
  title: string;
  steps: InteractiveBoardStep[];
  onComplete: () => void;
}

export const InteractiveLessonBoard: React.FC<InteractiveLessonBoardProps> = ({
  title,
  steps,
  onComplete,
}) => {
  const { profile, openCurator } = useAppStore();
  const [stepIdx, setStepIdx] = useState(0);
  const [solvedSteps, setSolvedSteps] = useState<Set<number>>(new Set());
  // The move the student actually played (may be an engine-approved alternative to expectedUci)
  const [playedUci, setPlayedUci] = useState<Record<number, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showArrows, setShowArrows] = useState(false);

  const step = steps[stepIdx];
  if (!step) return null;

  const orientation = step.fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const isSolved = solvedSteps.has(stepIdx);

  const handleMove = (from: string, to: string, promo?: 'q' | 'r' | 'b' | 'n') => {
    const chess = new Chess(step.fen);
    try {
      const mv = chess.move({ from, to, promotion: promo });
      if (!mv) return false;
      const uci = `${mv.from}${mv.to}${mv.promotion || ''}`;
      // The main move, an engine-approved equivalent, or any mate counts as correct
      if (uci === step.expectedUci || step.acceptUci?.includes(uci) || chess.isCheckmate()) {
        audioVfx.playSuccess(profile?.settings.soundPack ?? 'lichess-sfx', profile?.settings.soundVolume ?? 0.7);
        setPlayedUci((prev) => ({ ...prev, [stepIdx]: uci }));
        const nextSet = new Set(solvedSteps);
        nextSet.add(stepIdx);
        setSolvedSteps(nextSet);
        setFeedback(
          uci === step.expectedUci
            ? `Верно! ${step.explanation}`
            : `Тоже сильно — движок оценивает этот ход не хуже. Основная идея урока: ${step.expectedUci.slice(0, 2)}→${step.expectedUci.slice(2, 4)}. ${step.explanation}`
        );
        if (nextSet.size >= steps.length) {
          onComplete();
        }
        return true;
      } else {
        audioVfx.playError(profile?.settings.soundPack ?? 'lichess-sfx', profile?.settings.soundVolume ?? 0.7);
        setFeedback('Неплохая попытка, но в этой теме идея другая. Попробуй подсказку со стрелками!');
        return false;
      }
    } catch {
      return false;
    }
  };

  return (
    <div className="cq-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <span className="cq-badge cq-badge-accent">Интерактивный разбор (RU · iPhone & Desktop)</span>
          <h4 className="cq-title-md" style={{ marginTop: 6 }}>
            {title} · Сцена {stepIdx + 1}/{steps.length}
          </h4>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="cq-btn cq-btn-sm"
            onClick={() => openCurator(step.fen, `Урок: ${title}`)}
          >
            Спросить куратора
          </button>
          <button type="button" className="cq-btn cq-btn-sm" onClick={() => setShowArrows((v) => !v)}>
            <HelpCircle size={14} />
            {showArrows ? 'Скрыть идею' : 'Показать стрелку'}
          </button>
        </div>
      </div>

      <div className="cq-board-workspace">
        <ChessBoard2D
          fen={isSolved ? (() => {
            const c = new Chess(step.fen);
            const uci = playedUci[stepIdx] ?? step.expectedUci;
            c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
            return c.fen();
          })() : step.fen}
          lastMove={(() => {
            const uci = isSolved ? (playedUci[stepIdx] ?? step.expectedUci) : step.setupUci;
            return uci ? { from: uci.slice(0, 2), to: uci.slice(2, 4) } : null;
          })()}
          orientation={orientation}
          interactive={!isSolved}
          pieceSet={profile?.settings.pieceSet}
          moveEffect={profile?.settings.moveEffect}
          showCoordinates={profile?.settings.showCoordinates}
          arrows={
            showArrows || isSolved
              ? step.arrows.map(([from, to]) => ({ from, to, color: '#14d9c4' }))
              : []
          }
          onMoveAttempt={handleMove}
        />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="cq-card" style={{ background: 'var(--bg-surface-2)' }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: 4 }}>
              Задание на доске ({orientation === 'w' ? 'ход белых' : 'ход чёрных'})
            </div>
            <p style={{ fontSize: '0.98rem', fontWeight: 600 }}>{step.prompt}</p>
          </div>

          {feedback && (
            <div
              className="cq-card"
              style={{
                borderColor: isSolved ? 'var(--accent-emerald)' : 'var(--accent-danger)',
                background: isSolved ? 'rgba(46, 229, 157, 0.08)' : 'rgba(255, 92, 108, 0.08)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                {isSolved && <CheckCircle2 size={18} color="var(--accent-emerald)" style={{ flexShrink: 0, marginTop: 2 }} />}
                <p style={{ fontSize: '0.92rem' }}>{feedback}</p>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {steps.map((_, idx) => (
              <button
                key={idx}
                type="button"
                className={`cq-btn cq-btn-sm ${idx === stepIdx ? 'cq-btn-primary' : ''}`}
                onClick={() => {
                  setStepIdx(idx);
                  setFeedback(solvedSteps.has(idx) ? steps[idx].explanation : null);
                }}
              >
                Сцена {idx + 1} {solvedSteps.has(idx) ? '✓' : ''}
              </button>
            ))}
            <button
              type="button"
              className="cq-btn cq-btn-sm"
              onClick={() => {
                const next = new Set(solvedSteps);
                next.delete(stepIdx);
                setSolvedSteps(next);
                setFeedback(null);
              }}
            >
              <RotateCcw size={14} /> Сбросить
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
