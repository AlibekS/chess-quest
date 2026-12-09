import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Award, Check, Flame, Trophy, Users } from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import { ACHIEVEMENTS_CATALOG } from '../data/achievements';
import { MENTORS } from '../data/characters';
import { getLevelFromXp } from '../modules/economy/EconomyEngine';

export const ProfilePage: React.FC = () => {
  const { profile, updateProfilePatch } = useAppStore();
  const base = import.meta.env.BASE_URL || '/';
  const [catFilter, setCatFilter] = useState('all');

  const userAch = useLiveQuery(
    () => (profile ? db.achievements.where('userId').equals(profile.id).toArray() : []),
    [profile?.id]
  );
  const attempts = useLiveQuery(
    () => (profile ? db.puzzleAttempts.where('userId').equals(profile.id).toArray() : []),
    [profile?.id]
  );
  const evProgress = useLiveQuery(
    () => (profile ? db.eventsProgress.get(`${profile.id}:winter-night-2026`) : undefined),
    [profile?.id]
  );

  if (!profile) return null;

  const lvl = getLevelFromXp(profile.xp);
  const achMap = new Map((userAch ?? []).map((a) => [a.achievementId, a]));
  const unlockedCount = (userAch ?? []).filter((a) => a.unlocked).length;
  const solvedCount = (attempts ?? []).filter((a) => a.solved).length;
  const totalAttempts = (attempts ?? []).length;

  const filteredAch = ACHIEVEMENTS_CATALOG.filter((a) => catFilter === 'all' || a.category === catFilter);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="cq-card-elevated" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <img
            src={`${base}${MENTORS.find((m) => m.id === profile.equippedAvatarId)?.portrait ?? MENTORS[0].portrait}`}
            alt={profile.displayName}
            style={{
              width: 78,
              height: 78,
              borderRadius: '50%',
              objectFit: 'cover',
              border: profile.equippedFrameId === 'frame-frost-crown'
                ? '3px solid var(--accent-ice)'
                : profile.equippedFrameId === 'frame-gold-laurel'
                  ? '3px solid var(--accent-gold)'
                  : '3px solid var(--accent-primary)',
            }}
          />
          <div>
            <span className="cq-badge cq-badge-gold">{profile.equippedTitle}</span>
            <h1 className="cq-title-xl" style={{ marginTop: 4 }}>{profile.displayName}</h1>
            <p className="cq-muted">
              {lvl.rankPiece} {lvl.rankNameRu} · Уровень {lvl.level} · {profile.xp} XP
            </p>
          </div>
        </div>

        <div className="cq-grid-3" style={{ gap: 10 }}>
          <div className="cq-card" style={{ padding: '10px 14px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Задач решено</div>
            <div className="mono" style={{ fontWeight: 800, fontSize: '1.15rem' }}>{solvedCount} / {totalAttempts}</div>
          </div>
          <div className="cq-card" style={{ padding: '10px 14px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Трофеи</div>
            <div className="mono" style={{ fontWeight: 800, fontSize: '1.15rem', color: 'var(--accent-gold)' }}>
              {unlockedCount} / {ACHIEVEMENTS_CATALOG.length}
            </div>
          </div>
          <div className="cq-card" style={{ padding: '10px 14px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Лучшая серия</div>
            <div className="mono" style={{ fontWeight: 800, fontSize: '1.15rem', color: 'var(--accent-emerald)' }}>
              <Flame size={14} style={{ verticalAlign: '-2px' }} /> {profile.bestStreakDays} дн.
            </div>
          </div>
        </div>
      </div>

      {/* Mentors & Characters Roster */}
      <div className="cq-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <Users size={18} color="var(--accent-primary)" />
          <h3 className="cq-title-md">Персонажи и Наставники</h3>
        </div>
        <div className="cq-grid-4">
          {MENTORS.map((m) => {
            const unlocked =
              m.starter ||
              (m.id === 'ice_queen_ally' && (evProgress?.bossStageCleared ?? 0) >= 3) ||
              (m.id === 'snowman_gm' && (evProgress?.adventClaimedDays.includes(6) ?? false));
            const active = profile.activeMentorId === m.id;
            return (
              <div
                key={m.id}
                className="cq-card"
                style={{
                  padding: 12,
                  opacity: unlocked ? 1 : 0.65,
                  borderColor: active ? m.accentColor : 'var(--border-subtle)',
                  background: 'var(--bg-surface-2)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <img
                    src={`${base}${m.portrait}`}
                    alt={m.name}
                    style={{ width: 50, height: 50, borderRadius: 12, objectFit: 'cover' }}
                  />
                  <div>
                    <div style={{ fontWeight: 800, fontSize: '0.86rem' }}>{m.name}</div>
                    <div style={{ fontSize: '0.72rem', color: m.accentColor }}>{m.epithet}</div>
                  </div>
                </div>
                <p style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                  {unlocked ? m.specialty : `Открывается: ${m.unlockRequirement}`}
                </p>
                <button
                  type="button"
                  disabled={!unlocked || active}
                  className={`cq-btn cq-btn-sm ${active ? '' : 'cq-btn-primary'}`}
                  onClick={() => updateProfilePatch({ activeMentorId: m.id, equippedAvatarId: m.id })}
                >
                  {active ? <><Check size={13} /> Активен</> : unlocked ? 'Выбрать наставником' : 'Закрыт'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Achievements Showcase */}
      <div className="cq-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Trophy size={18} color="var(--accent-gold)" />
            <h3 className="cq-title-md">Витрина достижений ({unlockedCount} / {ACHIEVEMENTS_CATALOG.length})</h3>
          </div>
          <div className="cq-tabs" style={{ padding: 3 }}>
            {['all', 'puzzles', 'diagnostic', 'lessons', 'arena', 'labyrinth', 'events', 'secret'].map((cat) => (
              <button
                key={cat}
                type="button"
                className={`cq-tab ${catFilter === cat ? 'active' : ''}`}
                style={{ padding: '4px 9px', fontSize: '0.75rem' }}
                onClick={() => setCatFilter(cat)}
              >
                {cat === 'all' ? 'Все' : cat}
              </button>
            ))}
          </div>
        </div>

        <div className="cq-grid-3">
          {filteredAch.map((a) => {
            const st = achMap.get(a.id);
            const done = st?.unlocked ?? false;
            const prog = st?.progress ?? 0;
            const hideText = a.hidden && !done;
            return (
              <div
                key={a.id}
                className="cq-card"
                style={{
                  padding: 12,
                  background: 'var(--bg-surface-2)',
                  borderColor: done ? 'var(--accent-gold)' : 'var(--border-subtle)',
                  opacity: done ? 1 : 0.72,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className={`cq-badge ${a.rarity === 'legendary' ? 'cq-badge-gold' : ''}`}>{a.rarity}</span>
                  <span className="mono" style={{ fontSize: '0.78rem', color: 'var(--accent-gold)' }}>
                    +{a.rewardCoins} ✦
                  </span>
                </div>
                <div style={{ fontWeight: 800, fontSize: '0.9rem', marginTop: 6 }}>
                  {done ? '🏆 ' : ''}
                  {hideText ? 'Скрытое достижение ???' : a.title}
                </div>
                <p style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 3 }}>
                  {hideText ? 'Откроется само при выполнении особого условия.' : a.description}
                </p>
                {!done && (
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 6 }} className="mono">
                    Прогресс: {prog} / {a.target}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
