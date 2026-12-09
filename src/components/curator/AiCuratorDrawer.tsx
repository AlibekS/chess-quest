import React, { useState } from 'react';
import { Bot, Send, Sparkles, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { askChessCurator, type CuratorAnswer } from '../../services/aiCuratorService';

export const AiCuratorDrawer: React.FC = () => {
  const { curatorOpen, curatorFen, curatorContext, closeCurator, profile, incrementAchievementProgress } =
    useAppStore();
  const [question, setQuestion] = useState('Какой здесь главный план и лучшая идея хода?');
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<CuratorAnswer | null>(null);

  if (!curatorOpen) return null;

  const handleAsk = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoading(true);
    try {
      const res = await askChessCurator({
        fen: curatorFen,
        userQuestion: question,
        lessonContext: curatorContext,
        geminiApiKey: profile?.settings.geminiApiKey,
      });
      setAnswer(res);
      await incrementAchievementProgress('ach-curator-5', 1);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        background: 'rgba(4, 8, 15, 0.72)',
        display: 'flex',
        justifyContent: 'flex-end',
      }}
      onClick={closeCurator}
    >
      <aside
        className="cq-card"
        style={{
          width: 'min(440px, 100vw)',
          height: '100dvh',
          borderRadius: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          overflowY: 'auto',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Bot size={22} color="var(--accent-primary)" />
            <div>
              <h3 className="cq-title-md">ИИ-Куратор</h3>
              <p className="cq-muted" style={{ fontSize: '0.78rem' }}>
                Опирается на Stockfish 19 + {profile?.settings.geminiApiKey ? 'Gemini API' : 'локальный разбор'}
              </p>
            </div>
          </div>
          <button type="button" className="cq-btn cq-btn-sm" onClick={closeCurator} aria-label="Закрыть куратора">
            <X size={16} />
          </button>
        </div>

        <div className="cq-card" style={{ background: 'var(--bg-surface-2)', padding: 12 }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: 4 }}>Контекст</div>
          <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 6 }}>{curatorContext}</div>
          <div className="mono" style={{ fontSize: '0.72rem', wordBreak: 'break-all', color: 'var(--text-secondary)' }}>
            {curatorFen}
          </div>
        </div>

        <form onSubmit={handleAsk} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label style={{ fontSize: '0.84rem', fontWeight: 700 }}>Твой вопрос по позиции</label>
          <textarea
            className="cq-input"
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Например: почему нельзя сразу забрать пешку или какой план выбрать?"
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {[
              'Какая главная угроза соперника?',
              'Почему мой план здесь пассивный?',
              'Какой эндшпиль выгоднее разменять?',
            ].map((q) => (
              <button key={q} type="button" className="cq-btn cq-btn-sm" onClick={() => setQuestion(q)}>
                {q}
              </button>
            ))}
          </div>
          <button type="submit" className="cq-btn cq-btn-primary" disabled={loading}>
            <Sparkles size={16} />
            {loading ? 'Считаю варианты Stockfish...' : 'Разобрать позицию'}
            <Send size={14} />
          </button>
        </form>

        {answer && (
          <div className="cq-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <span className="cq-badge cq-badge-accent">Оценка: {answer.evalLabel}</span>
              <span className="cq-badge cq-badge-gold">
                Лучший ход: <span className="mono">{answer.bestMoveSan}</span>
              </span>
            </div>
            <p style={{ fontSize: '0.94rem', lineHeight: 1.55 }}>{answer.explanation}</p>
            {answer.pvLineSan && (
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Линия движка: <span className="mono">{answer.pvLineSan}</span>
              </div>
            )}
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              {answer.usedGemini
                ? 'Объяснение сгенерировано Gemini 2.5 Flash поверх анализа Stockfish.'
                : 'Локальный режим без ключа Gemini. Для глубокого диалога можно добавить бесплатный ключ Google AI Studio в Настройках.'}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
