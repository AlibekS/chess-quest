import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Award,
  BookOpen,
  Compass,
  Flame,
  Gamepad2,
  Home,
  Menu,
  MessageSquareHeart,
  Settings,
  ShoppingBag,
  Snowflake,
  Sparkles,
  Swords,
  Target,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { getMentorById } from '../../data/characters';
import { getLevelFromXp } from '../../modules/economy/EconomyEngine';
import { audioVfx } from '../../services/audioVfxService';

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    profile,
    toasts,
    dismissToast,
    previewTheme,
    previewExpiresAt,
    clearThemePreview,
    openCurator,
    curatorFen,
  } = useAppStore();
  const [moreOpen, setMoreOpen] = useState(false);
  const [previewSecsLeft, setPreviewSecsLeft] = useState(0);
  const location = useLocation();
  const navigate = useNavigate();

  const base = import.meta.env.BASE_URL || '/';

  // Unlock iOS Safari audio on first pointer interaction anywhere in app
  useEffect(() => {
    const unlock = () => audioVfx.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);

  // Warm up the move sounds of the selected pack
  const soundPack = profile?.settings.soundPack;
  useEffect(() => {
    if (soundPack) audioVfx.preload(soundPack);
  }, [soundPack]);

  useEffect(() => {
    if (!previewExpiresAt) {
      setPreviewSecsLeft(0);
      return;
    }
    const tick = () => {
      setPreviewSecsLeft(Math.max(0, Math.ceil((previewExpiresAt - Date.now()) / 1000)));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [previewExpiresAt]);

  if (!profile) return null;

  const mentor = getMentorById(profile.activeMentorId);
  const lvl = getLevelFromXp(profile.xp);
  const activeTheme = previewTheme ?? profile.settings.theme;
  const showSnow = activeTheme === 'winter-ice' && !profile.settings.reducedMotion;

  const navLinks = [
    { to: '/', label: 'Хаб', icon: Home },
    { to: '/diagnostic', label: 'Диагностика', icon: Activity },
    { to: '/puzzles', label: 'Задачи', icon: Target, badge: '∞' },
    { to: '/lessons', label: 'Уроки', icon: BookOpen },
    { to: '/play', label: 'Арена и Прорыв', icon: Swords },
    { to: '/labyrinth', label: 'Лабиринт', icon: Compass },
    { to: '/events', label: 'Зимний ивент', icon: Snowflake, accent: true },
    { to: '/shop', label: 'Магазин и скины', icon: ShoppingBag },
    { to: '/profile', label: 'Профиль', icon: Award },
    { to: '/settings', label: 'Настройки', icon: Settings },
  ];

  return (
    <div className="app-shell">
      {/* Winter Snow Particles when Winter Ice 2026 theme is active */}
      {showSnow && (
        <div className="winter-snow-layer" aria-hidden="true">
          {Array.from({ length: 18 }).map((_, i) => (
            <span
              key={i}
              className="winter-flake"
              style={{
                left: `${(i * 5.7) % 100}%`,
                animationDuration: `${7 + (i % 6) * 2}s`,
                animationDelay: `${-(i * 0.9)}s`,
                width: i % 3 === 0 ? 6 : 4,
                height: i % 3 === 0 ? 6 : 4,
              }}
            />
          ))}
        </div>
      )}

      {/* Desktop Sidebar */}
      <aside className="sidebar-nav">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 6px' }}>
          <img
            src={`${base}icons/icon-192.png`}
            alt="ChessQuest"
            style={{ width: 40, height: 40, borderRadius: 10, border: '1px solid var(--border-strong)' }}
          />
          <div>
            <div className="font-display" style={{ fontSize: '1.08rem', fontWeight: 800 }}>
              ChessQuest
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--accent-primary)', fontWeight: 700 }}>
              {profile.displayName} · {lvl.rankPiece} Ур.{lvl.level}
            </div>
          </div>
        </div>

        {/* Mentor Mini Card */}
        <div
          className="cq-card"
          style={{ padding: 11, background: 'var(--bg-surface-2)', display: 'flex', gap: 10, alignItems: 'center' }}
        >
          <img
            src={`${base}${mentor.portrait}`}
            alt={mentor.name}
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              objectFit: 'cover',
              border: `2px solid ${mentor.accentColor}`,
            }}
          />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {mentor.name}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{mentor.epithet}</div>
          </div>
        </div>

        {/* Economy & Streak Bar */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div className="cq-card" style={{ padding: '8px 10px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Знания</div>
            <div className="mono" style={{ fontWeight: 800, color: 'var(--accent-gold)', fontSize: '0.96rem' }}>
              ✦ {profile.coins}
            </div>
          </div>
          <div className="cq-card" style={{ padding: '8px 10px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Серия</div>
            <div className="mono" style={{ fontWeight: 800, color: 'var(--accent-emerald)', fontSize: '0.96rem' }}>
              <Flame size={13} style={{ verticalAlign: '-2px' }} /> {profile.streakDays}д
            </div>
          </div>
        </div>

        {/* Nav List */}
        <nav style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
          {navLinks.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              >
                <Icon size={18} color={item.accent ? 'var(--accent-ice)' : undefined} />
                <span style={{ flex: 1 }}>{item.label}</span>
                {item.badge && (
                  <span className="cq-badge cq-badge-accent" style={{ padding: '1px 7px', fontSize: '0.7rem' }}>
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <button
          type="button"
          className="cq-btn cq-btn-primary"
          onClick={() => openCurator(curatorFen, 'Быстрая консультация')}
        >
          <MessageSquareHeart size={16} />
          Вопрос куратору
        </button>
      </aside>

      {/* Main Viewport */}
      <div className="main-viewport">
        {/* Mobile Top Bar (iPhone 14) */}
        <header className="mobile-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }} onClick={() => navigate('/')}>
            <img
              src={`${base}icons/icon-192.png`}
              alt="ChessQuest"
              style={{ width: 30, height: 30, borderRadius: 8 }}
            />
            <div>
              <div className="font-display" style={{ fontSize: '0.88rem', fontWeight: 800 }}>
                ChessQuest
              </div>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)' }}>
                {lvl.rankPiece} Ур.{lvl.level}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="cq-badge cq-badge-gold mono">✦ {profile.coins}</span>
            <span className="cq-badge mono">
              <Flame size={12} color="var(--accent-gold)" /> {profile.streakDays}
            </span>
            <button
              type="button"
              className="cq-btn cq-btn-sm cq-btn-primary"
              style={{ padding: '6px 9px', minHeight: 32 }}
              onClick={() => openCurator(curatorFen, 'Мобильный вопрос куратору')}
              aria-label="Вопрос куратору"
            >
              <Sparkles size={14} />
            </button>
          </div>
        </header>

        {/* 30-second Theme Try-On Banner */}
        {previewTheme && (
          <div
            style={{
              background: 'var(--accent-gold)',
              color: 'var(--accent-gold-ink)',
              padding: '8px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              fontWeight: 800,
              fontSize: '0.85rem',
              zIndex: 35,
            }}
          >
            <span>Примерка темы «{previewTheme}» · осталось {previewSecsLeft} с</span>
            <button
              type="button"
              className="cq-btn cq-btn-sm"
              style={{ background: '#111827', color: '#fff', border: 'none' }}
              onClick={clearThemePreview}
            >
              Завершить примерку
            </button>
          </div>
        )}

        <main className="page-container">{children}</main>
      </div>

      {/* Mobile Bottom Dock (iPhone 14) */}
      <nav className="mobile-bottom-dock" aria-label="Нижняя навигация">
        <NavLink to="/" end className={({ isActive }) => `dock-item ${isActive ? 'active' : ''}`}>
          <Home size={19} />
          <span>Хаб</span>
        </NavLink>
        <NavLink to="/puzzles" className={({ isActive }) => `dock-item ${isActive ? 'active' : ''}`}>
          <Target size={19} />
          <span>Задачи</span>
        </NavLink>
        <NavLink to="/lessons" className={({ isActive }) => `dock-item ${isActive ? 'active' : ''}`}>
          <BookOpen size={19} />
          <span>Уроки</span>
        </NavLink>
        <NavLink to="/play" className={({ isActive }) => `dock-item ${isActive ? 'active' : ''}`}>
          <Gamepad2 size={19} />
          <span>Арена</span>
        </NavLink>
        <button
          type="button"
          className={`dock-item ${moreOpen ? 'active' : ''}`}
          onClick={() => setMoreOpen((v) => !v)}
        >
          <Menu size={19} />
          <span>Ещё</span>
        </button>
      </nav>

      {/* Mobile "More" Drawer */}
      {moreOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(5, 8, 16, 0.72)',
            zIndex: 70,
            display: 'flex',
            alignItems: 'flex-end',
          }}
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="cq-card"
            style={{
              width: '100%',
              borderBottomLeftRadius: 0,
              borderBottomRightRadius: 0,
              paddingBottom: 'calc(20px + var(--safe-bottom))',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="cq-title-md">Все разделы ChessQuest</h3>
              <button type="button" className="cq-btn cq-btn-sm" onClick={() => setMoreOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="cq-grid-2" style={{ gap: 8 }}>
              {[
                { to: '/diagnostic', label: 'Диагностика (4 партии)', icon: Activity },
                { to: '/labyrinth', label: 'Шахматный лабиринт', icon: Compass },
                { to: '/events', label: 'Зимний ивент 2026', icon: Snowflake },
                { to: '/shop', label: 'Магазин и скины', icon: ShoppingBag },
                { to: '/profile', label: 'Профиль и ачивки', icon: Award },
                { to: '/settings', label: 'Настройки и Sync', icon: Settings },
              ].map((m) => {
                const Icon = m.icon;
                return (
                  <NavLink
                    key={m.to}
                    to={m.to}
                    className="cq-btn"
                    style={{ justifyContent: 'flex-start', padding: '12px 14px' }}
                  >
                    <Icon size={17} color="var(--accent-primary)" />
                    <span style={{ fontSize: '0.84rem' }}>{m.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Toasts */}
      {toasts.length > 0 && (
        <div
          style={{
            position: 'fixed',
            right: 14,
            bottom: 84,
            zIndex: 85,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            maxWidth: 'min(340px, calc(100vw - 28px))',
          }}
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className="cq-card-elevated"
              style={{
                padding: '10px 14px',
                borderColor:
                  t.kind === 'achievement'
                    ? 'var(--accent-gold)'
                    : t.kind === 'error'
                      ? 'var(--accent-danger)'
                      : 'var(--accent-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontWeight: 800, fontSize: '0.86rem' }}>{t.title}</div>
                {t.subtitle && <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>{t.subtitle}</div>}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
