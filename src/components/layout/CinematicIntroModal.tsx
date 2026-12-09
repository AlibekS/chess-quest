import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Check, Crown, Sparkles, Swords } from 'lucide-react';
import { MENTORS } from '../../data/characters';
import { useAppStore } from '../../store/useAppStore';
import { fetchExternalRatings } from '../../services/externalChessApi';
import { db } from '../../db/database';

interface CinematicIntroModalProps {
  onClose?: () => void;
}

export const CinematicIntroModal: React.FC<CinematicIntroModalProps> = ({ onClose }) => {
  const { profile, updateProfilePatch, pushToast, unlockAchievement } = useAppStore();
  const navigate = useNavigate();
  const base = import.meta.env.BASE_URL || '/';

  const [step, setStep] = useState<'emblem' | 'mentor' | 'calibration'>('emblem');
  const [selectedMentor, setSelectedMentor] = useState(profile?.activeMentorId ?? 'ignis');
  const [nick, setNick] = useState(profile?.chessComNick ?? 'Atallum');
  const [startRating, setStartRating] = useState(profile?.startRating ?? 1545);
  const [syncing, setSyncing] = useState(false);

  if (!profile) return null;

  const starterMentors = MENTORS.filter((m) => m.starter);

  const finishIntro = async (goTo: '/diagnostic' | '/puzzles' | '/') => {
    setSyncing(true);
    try {
      const snap = await fetchExternalRatings(nick, nick, profile.id);
      await db.externalSnapshots.put(snap);
      await unlockAchievement('ach-sync-ext');
    } catch {
      // ignore if offline
    }
    await updateProfilePatch({
      displayName: nick.trim() || 'Atallum',
      chessComNick: nick.trim() || 'Atallum',
      lichessNick: nick.trim() || 'Atallum',
      startRating: Number(startRating) || 1545,
      activeMentorId: selectedMentor,
      equippedAvatarId: selectedMentor,
      introCompleted: true,
    });
    setSyncing(false);
    pushToast({
      title: 'Профиль арены готов!',
      subtitle: 'Никаких замков — задачи и ступени открыты сразу.',
      kind: 'reward',
    });
    onClose?.();
    navigate(goTo);
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 95,
        background: 'radial-gradient(circle at 50% 25%, #162236 0%, #070a10 75%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        overflowY: 'auto',
      }}
    >
      <div className="cq-card-elevated" style={{ width: 'min(820px, 100%)', padding: 'clamp(18px, 3vw, 32px)' }}>
        {step === 'emblem' && (
          <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18 }}>
            <img
              src={`${base}icons/icon-512.png`}
              alt="ChessQuest"
              style={{
                width: 112,
                height: 112,
                borderRadius: 24,
                boxShadow: '0 0 44px rgba(20, 217, 196, 0.35)',
              }}
            />
            <span className="cq-badge cq-badge-accent">Личная арена для уровня 1500+ Elo</span>
            <h1 className="cq-title-xl">Добро пожаловать в ChessQuest</h1>
            <p className="cq-muted" style={{ maxWidth: 560, fontSize: '1rem' }}>
              Никаких обязательных «матов в 2 хода» и скучных запертых ступеней. Сначала сыграй со Stockfish (2 партии 5+0 и 2 партии 15+10),
              получи 10-осевой рентген слабых мест и персональный план роста до 1800+.
            </p>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center', marginTop: 6 }}>
              <button type="button" className="cq-btn cq-btn-primary" onClick={() => setStep('mentor')}>
                <Sparkles size={17} /> Выбрать Наставника и войти
                <ArrowRight size={17} />
              </button>
              <button type="button" className="cq-btn" onClick={() => finishIntro('/')}>
                Пропустить интро
              </button>
            </div>
          </div>
        )}

        {step === 'mentor' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h2 className="cq-title-md">Выбери своего Наставника</h2>
                <p className="cq-muted">Будет разбирать твои партии, подкалывать за зевки и сопровождать по арене.</p>
              </div>
              <span className="cq-badge">Шаг 1 из 2</span>
            </div>

            <div className="cq-grid-3" style={{ gap: 12 }}>
              {starterMentors.map((m) => {
                const active = selectedMentor === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMentor(m.id)}
                    className="cq-card"
                    style={{
                      textAlign: 'left',
                      cursor: 'pointer',
                      padding: 12,
                      borderColor: active ? m.accentColor : 'var(--border-subtle)',
                      boxShadow: active ? `0 0 22px ${m.accentColor}33` : undefined,
                      background: active ? 'var(--bg-surface-2)' : 'var(--bg-surface-1)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                      <img
                        src={`${base}${m.portrait}`}
                        alt={m.name}
                        style={{
                          width: 56,
                          height: 56,
                          borderRadius: 12,
                          objectFit: 'cover',
                          border: `2px solid ${m.accentColor}`,
                        }}
                      />
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '0.92rem' }}>{m.name}</div>
                        <div style={{ fontSize: '0.75rem', color: m.accentColor, fontWeight: 700 }}>{m.epithet}</div>
                      </div>
                    </div>
                    <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{m.specialty}</p>
                    <p style={{ fontSize: '0.76rem', fontStyle: 'italic', color: 'var(--text-muted)' }}>
                      «{m.lines.greeting[0]}»
                    </p>
                    {active && (
                      <span className="cq-badge cq-badge-accent" style={{ alignSelf: 'flex-start' }}>
                        <Check size={12} /> Выбран
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <button type="button" className="cq-btn" onClick={() => setStep('emblem')}>
                Назад
              </button>
              <button type="button" className="cq-btn cq-btn-primary" onClick={() => setStep('calibration')}>
                Далее: калибровка Elo <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 'calibration' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 className="cq-title-md">Калибровка профиля и ники</h2>
                <p className="cq-muted">Подтягиваем реальные рейтинги и дебюты с Chess.com и Lichess.</p>
              </div>
              <span className="cq-badge">Шаг 2 из 2</span>
            </div>

            <div className="cq-grid-2">
              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 700, display: 'block', marginBottom: 6 }}>
                  Ник на Chess.com и Lichess
                </label>
                <input
                  className="cq-input"
                  value={nick}
                  onChange={(e) => setNick(e.target.value)}
                  placeholder="Atallum"
                />
              </div>
              <div>
                <label style={{ fontSize: '0.82rem', fontWeight: 700, display: 'block', marginBottom: 6 }}>
                  Текущий рейтинг (шкала Chess.com)
                </label>
                <input
                  type="number"
                  className="cq-input mono"
                  value={startRating}
                  min={800}
                  max={2500}
                  onChange={(e) => setStartRating(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="cq-card" style={{ background: 'var(--bg-surface-2)', fontSize: '0.86rem' }}>
              <strong>Умная калибровка:</strong> в интерфейсе отображается привычная шкала Chess.com ({startRating}), а задачи
              автоматически подбираются из базы Lichess на уровне ~{startRating + (profile.settings.lichessOffset ?? 290)} без
              элементарных матов в 1–2 хода.
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 6 }}>
              <button type="button" className="cq-btn" onClick={() => setStep('mentor')}>
                Назад
              </button>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="cq-btn"
                  disabled={syncing}
                  onClick={() => finishIntro('/puzzles')}
                >
                  Сразу к задачам
                </button>
                <button
                  type="button"
                  className="cq-btn cq-btn-primary"
                  disabled={syncing}
                  onClick={() => finishIntro('/diagnostic')}
                >
                  <Swords size={16} />
                  {syncing ? 'Сверка профиля...' : 'Начать Диагностику (4 партии)'}
                  <Crown size={15} />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
