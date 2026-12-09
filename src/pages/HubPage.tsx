import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Clock,
  Compass,
  Flame,
  RefreshCw,
  Snowflake,
  Swords,
  Target,
  TrendingUp,
} from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import { ATALLUM_DEFAULT_SNAPSHOT, fetchExternalRatings } from '../services/externalChessApi';
import { getLevelFromXp } from '../modules/economy/EconomyEngine';
import { SkillRadar10 } from '../components/radar/SkillRadar10';
import { build10AxisRadar } from '../modules/diagnostic/MotifDetector';
import { getMentorById } from '../data/characters';

export const HubPage: React.FC = () => {
  const { profile, pushToast, unlockAchievement } = useAppStore();
  const navigate = useNavigate();
  const base = import.meta.env.BASE_URL || '/';

  const [missionMins, setMissionMins] = useState<15 | 30 | 60>(30);
  const [refreshingExt, setRefreshingExt] = useState(false);

  const extSnapshot = useLiveQuery(
    () => (profile ? db.externalSnapshots.where('userId').equals(profile.id).first() : undefined),
    [profile?.id]
  );
  const latestDiag = useLiveQuery(
    () => (profile ? db.diagnostics.where('userId').equals(profile.id).reverse().first() : undefined),
    [profile?.id]
  );
  const quests = useLiveQuery(
    () => (profile ? db.quests.where('userId').equals(profile.id).toArray() : []),
    [profile?.id]
  );
  const lessonProg = useLiveQuery(
    () => (profile ? db.lessonProgress.where('userId').equals(profile.id).toArray() : []),
    [profile?.id]
  );
  const puzzleAttempts = useLiveQuery(
    () => (profile ? db.puzzleAttempts.where('userId').equals(profile.id).toArray() : []),
    [profile?.id]
  );
  const overallRating = useLiveQuery(
    () => (profile ? db.skillRatings.get(`${profile.id}:overall`) : undefined),
    [profile?.id]
  );

  useEffect(() => {
    if (profile && !extSnapshot) {
      db.externalSnapshots.put({ ...ATALLUM_DEFAULT_SNAPSHOT, userId: profile.id }).catch(() => {});
    }
  }, [profile, extSnapshot]);

  if (!profile) return null;

  const snap = extSnapshot ?? ATALLUM_DEFAULT_SNAPSHOT;
  const lvl = getLevelFromXp(profile.xp);
  const mentor = getMentorById(profile.activeMentorId);
  const completedLessons = (lessonProg ?? []).filter((l) => l.status === 'completed').length;
  const solvedPuzzles = (puzzleAttempts ?? []).filter((a) => a.solved).length;
  const baselineRadar = latestDiag?.axes?.length
    ? latestDiag.axes
    : build10AxisRadar([], snap, profile.startRating).axes;

  const chessComPuzzleEq = Math.round((overallRating?.rating ?? 1835) - profile.settings.lichessOffset);

  const handleRefreshExt = async () => {
    setRefreshingExt(true);
    try {
      const fresh = await fetchExternalRatings(profile.chessComNick, profile.lichessNick, profile.id);
      await db.externalSnapshots.put(fresh);
      await unlockAchievement('ach-sync-ext');
      pushToast({
        title: `Профиль ${profile.chessComNick} обновлён`,
        subtitle: `Chess.com Rapid ${fresh.chessCom.rapid} · Lichess Задачи ${fresh.lichess.puzzle}`,
        kind: 'info',
      });
    } finally {
      setRefreshingExt(false);
    }
  };

  const missionPlan =
    missionMins === 15
      ? [
          { label: '10 адаптивных задач (без матов в 1–2 хода)', to: '/puzzles', icon: Target },
          { label: '1 раунд «Цейтнот-Арена 30с»', to: '/play', icon: Swords },
        ]
      : missionMins === 30
        ? [
            { label: '15 задач по слабым осям радара', to: '/puzzles', icon: Target },
            { label: '1 урок рекомендуемой Ступени 6', to: '/lessons', icon: BookOpen },
            { label: '1 тренировочная партия или этап Босса', to: '/play', icon: Swords },
          ]
        : [
            { label: '20 задач + 3 задачи на глубину расчёта', to: '/puzzles', icon: Target },
            { label: '1 полный урок + экзамен или практика', to: '/lessons', icon: BookOpen },
            { label: '1 партия диагностики 15+10 или забег в Лабиринт', to: '/diagnostic', icon: Compass },
          ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Hero Banner */}
      <section className="cq-card-elevated cq-hero-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span className="cq-badge cq-badge-accent">
              {lvl.rankPiece} {lvl.rankNameRu} · Ур. {lvl.level}
            </span>
            <span className="cq-badge cq-badge-gold">{profile.equippedTitle}</span>
            <span className="cq-badge">
              <Flame size={13} color="var(--accent-gold)" /> Серия {profile.streakDays} дн.
            </span>
          </div>

          <h1 className="cq-title-xl">Арена роста {profile.displayName}</h1>
          <p className="cq-muted">
            «{mentor.lines.greeting[0]}» — <strong style={{ color: mentor.accentColor }}>{mentor.name}</strong>
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxWidth: 460 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              <span>Опыт до Уровня {Math.min(100, lvl.level + 1)}</span>
              <span className="mono">{lvl.currentLevelXp} / {lvl.nextLevelXp} XP</span>
            </div>
            <div className="cq-progress-track">
              <div className="cq-progress-fill" style={{ width: `${lvl.progressPct}%` }} />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
            <button type="button" className="cq-btn cq-btn-primary" onClick={() => navigate('/diagnostic')}>
              <Activity size={16} />
              {latestDiag?.status === 'completed' ? 'Радар и пересдача' : 'Пройти диагностику (4 партии)'}
            </button>
            <button type="button" className="cq-btn" onClick={() => navigate('/puzzles')}>
              <Target size={16} />
              Задачи ({solvedPuzzles} решено)
            </button>
          </div>
        </div>

        {/* Winter 2026 Featured Event Card */}
        <div
          className="cq-card"
          style={{
            background: 'linear-gradient(145deg, rgba(13, 35, 62, 0.96), rgba(16, 23, 35, 0.96))',
            borderColor: 'rgba(109, 224, 255, 0.35)',
            display: 'flex',
            gap: 12,
            alignItems: 'center',
            cursor: 'pointer',
          }}
          onClick={() => navigate('/events')}
        >
          <img
            src={`${base}assets/characters/boss_ice_queen.webp`}
            alt="Ледяной Ферзь"
            style={{ width: 78, height: 78, borderRadius: 14, objectFit: 'cover', border: '2px solid var(--accent-ice)' }}
          />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, color: 'var(--accent-ice)', fontSize: '0.74rem', fontWeight: 800 }}>
              <Snowflake size={14} /> СЕЗОННЫЙ ИВЕНТ 2026
            </div>
            <div style={{ fontWeight: 800, fontSize: '1rem', marginTop: 2 }}>Зимняя шахматная ночь</div>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
              Адвент-календарь, Новогодний Шторм и босс «Ледяной Ферзь».
            </p>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.78rem', color: 'var(--accent-gold)', fontWeight: 700, marginTop: 6 }}>
              Открыть арену события <ArrowRight size={13} />
            </span>
          </div>
        </div>
      </section>

      {/* Real Ratings Card + Daily Mission */}
      <div className="cq-grid-2">
        {/* External Chess.com & Lichess Snapshot */}
        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <TrendingUp size={18} color="var(--accent-primary)" />
              <h3 className="cq-title-md">Реальный профиль {snap.chessCom.username}</h3>
            </div>
            <button type="button" className="cq-btn cq-btn-sm" onClick={handleRefreshExt} disabled={refreshingExt}>
              <RefreshCw size={13} /> {refreshingExt ? 'Загрузка...' : 'Сверить'}
            </button>
          </div>

          <div className="cq-grid-3" style={{ gap: 10 }}>
            <div className="cq-card" style={{ padding: 10, background: 'var(--bg-surface-2)' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Chess.com Rapid</div>
              <div className="mono" style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--accent-primary)' }}>
                {snap.chessCom.rapid}
              </div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>пик {snap.chessCom.rapidBest}</div>
            </div>
            <div className="cq-card" style={{ padding: 10, background: 'var(--bg-surface-2)' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Chess.com Blitz</div>
              <div className="mono" style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--accent-gold)' }}>
                {snap.chessCom.blitz}
              </div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>пик {snap.chessCom.blitzBest}</div>
            </div>
            <div className="cq-card" style={{ padding: 10, background: 'var(--bg-surface-2)' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Lichess Задачи</div>
              <div className="mono" style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--accent-emerald)' }}>
                {snap.lichess.puzzle}
              </div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Rapid {snap.lichess.rapid}</div>
            </div>
          </div>

          <p className="cq-muted" style={{ fontSize: '0.84rem' }}>
            Рейтинг задач в ChessQuest: <strong className="mono" style={{ color: 'var(--text-primary)' }}>{chessComPuzzleEq}</strong>{' '}
            (шкала Chess.com · Lichess экв. <span className="mono">{overallRating?.rating ?? 1835}</span>). Выполнено уроков:{' '}
            <strong>{completedLessons}</strong> из 120.
          </p>
        </div>

        {/* Daily Mission Configurator */}
        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Clock size={18} color="var(--accent-gold)" />
              <h3 className="cq-title-md">Миссия дня</h3>
            </div>
            <div className="cq-tabs" style={{ padding: 3 }}>
              {([15, 30, 60] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`cq-tab ${missionMins === m ? 'active' : ''}`}
                  style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                  onClick={() => setMissionMins(m)}
                >
                  {m} мин
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {missionPlan.map((step) => {
              const Icon = step.icon;
              return (
                <button
                  key={step.label}
                  type="button"
                  className="cq-btn"
                  style={{ justifyContent: 'space-between', textAlign: 'left', width: '100%' }}
                  onClick={() => navigate(step.to)}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    <Icon size={16} color="var(--accent-primary)" />
                    <span>{step.label}</span>
                  </span>
                  <ArrowRight size={15} />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Skill Radar Preview + Active Quests */}
      <div className="cq-grid-2">
        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="cq-title-md">Профиль навыков (10 осей)</h3>
            <button type="button" className="cq-btn cq-btn-sm" onClick={() => navigate('/diagnostic')}>
              Подробнее
            </button>
          </div>
          <SkillRadar10 axes={baselineRadar} size={310} />
          {!latestDiag?.completedAt && (
            <p className="cq-muted" style={{ fontSize: '0.8rem', textAlign: 'center' }}>
              Сейчас показана базовая оценка по профилю Atallum. Пройди 4 партии в Диагностике для точного рентгена.
            </p>
          )}
        </div>

        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 className="cq-title-md">Активные квесты</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {(quests ?? []).slice(0, 5).map((q) => {
              const pct = Math.min(100, Math.round((q.progress / q.target) * 100));
              return (
                <div key={q.id} className="cq-card" style={{ padding: 12, background: 'var(--bg-surface-2)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                      {q.completed ? '✓ ' : ''}
                      {q.title}
                    </div>
                    <span className="cq-badge cq-badge-gold mono">+{q.rewardCoins} ✦</span>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '3px 0 6px' }}>
                    {q.description}
                  </div>
                  <div className="cq-progress-track" style={{ height: 6 }}>
                    <div className="cq-progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
