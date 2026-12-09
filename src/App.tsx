import React, { useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useAppStore } from './store/useAppStore';
import { contentCache } from './services/contentCache';
import { AppShell } from './components/layout/AppShell';
import { CinematicIntroModal } from './components/layout/CinematicIntroModal';
import { AiCuratorDrawer } from './components/curator/AiCuratorDrawer';
import { HubPage } from './pages/HubPage';
import { DiagnosticPage } from './pages/DiagnosticPage';
import { PuzzlesPage } from './pages/PuzzlesPage';
import { LessonsPage } from './pages/LessonsPage';
import { PlayArenaPage } from './pages/PlayArenaPage';
import { LabyrinthPage } from './pages/LabyrinthPage';
import { EventsPage } from './pages/EventsPage';
import { ShopWardrobePage } from './pages/ShopWardrobePage';
import { ProfilePage } from './pages/ProfilePage';
import { SettingsPage } from './pages/SettingsPage';

export const App: React.FC = () => {
  const { initialized, profile, initApp } = useAppStore();

  useEffect(() => {
    initApp().then(() => contentCache.prewarmAll());
  }, [initApp]);

  if (!initialized || !profile) {
    return (
      <div
        style={{
          minHeight: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          background: 'var(--bg-canvas)',
        }}
      >
        <div className="font-display" style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--accent-primary)' }}>
          ChessQuest
        </div>
        <div className="cq-muted">Инициализация арены и локальной базы...</div>
      </div>
    );
  }

  return (
    <HashRouter>
      {!profile.introCompleted && <CinematicIntroModal />}
      <AppShell>
        <Routes>
          <Route path="/" element={<HubPage />} />
          <Route path="/diagnostic" element={<DiagnosticPage />} />
          <Route path="/puzzles" element={<PuzzlesPage />} />
          <Route path="/lessons" element={<LessonsPage />} />
          <Route path="/play" element={<PlayArenaPage />} />
          <Route path="/labyrinth" element={<LabyrinthPage />} />
          <Route path="/events" element={<EventsPage />} />
          <Route path="/shop" element={<ShopWardrobePage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
      <AiCuratorDrawer />
    </HashRouter>
  );
};

export default App;
