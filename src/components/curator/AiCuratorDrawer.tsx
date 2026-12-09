import React, { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bot, Send, Sparkles, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { db } from '../../db/database';
import {
  askChessCurator,
  type CuratorAnswer,
  type CuratorFacts,
  type CuratorTurn,
  resolveCuratorProvider,
} from '../../services/aiCuratorService';
import { ChessBoard2D, type BoardArrow } from '../board/ChessBoard2D';

const QUICK_QUESTIONS = [
  'Какой лучший ход и почему?',
  'Какая главная угроза соперника?',
  'Какой здесь план?',
  'Выгодны ли мне размены?',
];

interface ChatEntry {
  role: 'user' | 'curator';
  text: string;
  meta?: CuratorAnswer;
  error?: boolean;
}

function isValidFen(fen: string): boolean {
  try {
    new Chess(fen.trim());
    return true;
  } catch {
    return false;
  }
}

export const AiCuratorDrawer: React.FC = () => {
  const { curatorOpen, curatorFen, curatorContext, closeCurator, openCurator, profile, incrementAchievementProgress } =
    useAppStore();
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [chat, setChat] = useState<ChatEntry[]>([]);
  const [facts, setFacts] = useState<CuratorFacts | null>(null);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [fenDraft, setFenDraft] = useState(curatorFen);
  const [fenError, setFenError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const requestIdRef = useRef(0);

  const latestDiag = useLiveQuery(
    () => (profile ? db.diagnostics.where('userId').equals(profile.id).reverse().first() : undefined),
    [profile?.id]
  );

  // A new position starts a new conversation
  useEffect(() => {
    requestIdRef.current++;
    setChat([]);
    setFacts(null);
    setLoading(false);
    setFenDraft(curatorFen);
    setFenError(null);
  }, [curatorFen]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [chat.length, loading, streamingText]);

  useEffect(() => {
    if (!curatorOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCurator();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [curatorOpen, closeCurator]);

  if (!curatorOpen) return null;

  const provider = resolveCuratorProvider(
    profile?.settings.curatorProvider,
    profile?.settings.anthropicApiKey,
    profile?.settings.geminiApiKey
  );
  const providerLabel = provider === 'claude' ? 'Claude' : provider === 'gemini' ? 'Gemini' : 'локальный разбор';

  const ask = async (q: string) => {
    const text = q.trim();
    if (!text || loading) return;
    const reqId = ++requestIdRef.current;
    const history: CuratorTurn[] = chat.filter((c) => !c.error).map((c) => ({ role: c.role, text: c.text }));
    setChat((prev) => [...prev, { role: 'user', text }]);
    setQuestion('');
    setLoading(true);
    setStreamingText(null);
    try {
      const res = await askChessCurator({
        fen: curatorFen,
        userQuestion: text,
        lessonContext: curatorContext,
        geminiApiKey: profile?.settings.geminiApiKey,
        anthropicApiKey: profile?.settings.anthropicApiKey,
        provider: profile?.settings.curatorProvider,
        onFacts: (f) => {
          if (reqId === requestIdRef.current) setFacts(f);
        },
        onDelta: (snapshot) => {
          if (reqId === requestIdRef.current) setStreamingText(snapshot);
        },
        playerRating: profile?.startRating,
        weaknesses: latestDiag?.topWeaknesses?.map((w) => w.labelRu),
        history,
        facts: facts ?? undefined,
      });
      if (reqId !== requestIdRef.current) return;
      setFacts(res.facts);
      setChat((prev) => [...prev, { role: 'curator', text: res.explanation, meta: res }]);
      void incrementAchievementProgress('ach-curator-5', 1);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setChat((prev) => [
        ...prev,
        {
          role: 'curator',
          text: `Не удалось разобрать позицию: ${err instanceof Error ? err.message : 'неизвестная ошибка'}`,
          error: true,
        },
      ]);
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
        setStreamingText(null);
      }
    }
  };

  const applyFen = () => {
    const f = fenDraft.trim();
    if (!isValidFen(f)) {
      setFenError('Некорректный FEN');
      return;
    }
    setFenError(null);
    if (f !== curatorFen) openCurator(f, 'Своя позиция');
  };

  const arrows: BoardArrow[] = [];
  if (facts?.bestMoveUci && facts.bestMoveUci.length >= 4) {
    arrows.push({ from: facts.bestMoveUci.slice(0, 2), to: facts.bestMoveUci.slice(2, 4), color: '#15781b' });
  }
  if (facts?.threat && facts.threat.evalSwingCp >= 60) {
    arrows.push({ from: facts.threat.uci.slice(0, 2), to: facts.threat.uci.slice(2, 4), color: '#882020' });
  }
  const orientation = curatorFen.split(' ')[1] === 'b' ? 'b' : 'w';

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
        role="dialog"
        aria-label="ИИ-Куратор"
        style={{
          width: 'min(460px, 100vw)',
          height: '100dvh',
          borderRadius: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          paddingBottom: 'calc(16px + var(--safe-bottom))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Bot size={22} color="var(--accent-primary)" />
            <div>
              <h3 className="cq-title-md">ИИ-Куратор</h3>
              <p className="cq-muted" style={{ fontSize: '0.78rem' }}>
                Stockfish 19 + {providerLabel} · {curatorContext}
              </p>
            </div>
          </div>
          <button type="button" className="cq-btn cq-btn-sm" onClick={closeCurator} aria-label="Закрыть куратора">
            <X size={16} />
          </button>
        </div>

        <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ maxWidth: 300, width: '100%', alignSelf: 'center' }}>
            <ChessBoard2D
              fen={curatorFen}
              orientation={orientation}
              interactive={false}
              pieceSet={profile?.settings.pieceSet}
              showCoordinates={profile?.settings.showCoordinates ?? true}
              arrows={arrows}
              allowDrawArrows={false}
            />
          </div>

          {facts && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <span className="cq-badge cq-badge-accent">Оценка: {facts.evalLabel}</span>
              <span className="cq-badge cq-badge-gold">
                Лучший: <span className="mono">{facts.bestMoveSan}</span>
              </span>
              {facts.threat && facts.threat.evalSwingCp >= 60 && (
                <span className="cq-badge cq-badge-danger">
                  Угроза: <span className="mono">{facts.threat.san}</span>
                </span>
              )}
            </div>
          )}

          {facts && facts.lines.length > 0 && (
            <div className="cq-card" style={{ background: 'var(--bg-surface-2)', padding: 10, fontSize: '0.8rem' }}>
              {facts.lines.map((l, i) => (
                <div key={i} style={{ display: 'flex', gap: 8 }}>
                  <span className="mono" style={{ minWidth: 54, color: 'var(--accent-gold)', fontWeight: 800 }}>
                    {l.evalLabel}
                  </span>
                  <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                    {l.san.join(' ')}
                  </span>
                </div>
              ))}
            </div>
          )}

          {chat.length === 0 && !loading && (
            <p className="cq-muted" style={{ fontSize: '0.86rem' }}>
              Задай вопрос о позиции — я сверюсь со Stockfish и объясню идею. Можно задавать уточняющие вопросы.
            </p>
          )}

          {chat.map((m, i) => (
            <div
              key={i}
              className={m.role === 'curator' ? 'cq-card-elevated' : 'cq-card'}
              style={{
                alignSelf: m.role === 'user' ? 'flex-end' : 'stretch',
                maxWidth: m.role === 'user' ? '85%' : undefined,
                padding: '10px 12px',
                background: m.role === 'user' ? 'var(--bg-surface-3)' : undefined,
                borderColor: m.error ? 'var(--accent-danger)' : undefined,
              }}
            >
              <p style={{ fontSize: '0.92rem', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>{m.text}</p>
              {m.meta?.warning && (
                <div style={{ fontSize: '0.74rem', color: 'var(--accent-danger)', marginTop: 6 }}>
                  {m.meta.warning} Показан локальный разбор.
                </div>
              )}
              {m.meta && !m.meta.warning && (
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 6 }}>
                  {m.meta.source === 'claude'
                    ? 'Claude поверх анализа Stockfish'
                    : m.meta.source === 'gemini'
                      ? 'Gemini поверх анализа Stockfish'
                      : 'Локальный разбор Stockfish'}
                </div>
              )}
            </div>
          ))}

          {loading && streamingText && (
            <div className="cq-card-elevated" style={{ padding: '10px 12px' }}>
              <p style={{ fontSize: '0.92rem', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>{streamingText}▍</p>
            </div>
          )}
          {loading && !streamingText && (
            <div className="cq-muted" style={{ fontSize: '0.86rem' }}>
              {facts ? `${providerLabel === 'локальный разбор' ? 'Формулирую' : providerLabel + ' думает над'} ответом…` : 'Считаю варианты Stockfish…'}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {QUICK_QUESTIONS.map((q) => (
            <button key={q} type="button" className="cq-btn cq-btn-sm" disabled={loading} onClick={() => ask(q)}>
              {q}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
          style={{ display: 'flex', gap: 8 }}
        >
          <textarea
            className="cq-input"
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void ask(question);
              }
            }}
            placeholder="Например: почему нельзя сразу забрать пешку?"
            style={{ flex: 1, resize: 'none' }}
          />
          <button type="submit" className="cq-btn cq-btn-primary" disabled={loading || !question.trim()} aria-label="Спросить">
            {loading ? <Sparkles size={16} /> : <Send size={16} />}
          </button>
        </form>

        <details style={{ fontSize: '0.8rem' }}>
          <summary className="cq-muted" style={{ cursor: 'pointer' }}>
            Своя позиция (FEN)
          </summary>
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <input
              className="cq-input mono"
              style={{ flex: 1, fontSize: '0.74rem' }}
              value={fenDraft}
              onChange={(e) => setFenDraft(e.target.value)}
            />
            <button type="button" className="cq-btn cq-btn-sm" onClick={applyFen}>
              Разобрать
            </button>
          </div>
          {fenError && <div style={{ color: 'var(--accent-danger)', marginTop: 4 }}>{fenError}</div>}
          {provider === 'local' && (
            <div className="cq-muted" style={{ marginTop: 6 }}>
              Для живого диалога добавь ключ Claude или Gemini в Настройках.
            </div>
          )}
        </details>
      </aside>
    </div>
  );
};
