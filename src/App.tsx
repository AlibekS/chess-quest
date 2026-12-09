import React, { Suspense, lazy, useEffect } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { useAppStore } from "./store/useAppStore";
import { contentCache } from "./services/contentCache";
import { AppShell } from "./components/layout/AppShell";
import { CinematicIntroModal } from "./components/layout/CinematicIntroModal";
import { AiCuratorDrawer } from "./components/curator/AiCuratorDrawer";
import { HubPage } from "./pages/HubPage";

// Route-level code splitting: the hub loads eagerly, other screens load on first visit (precached by the PWA)
const DiagnosticPage = lazy(() =>
  import("./pages/DiagnosticPage").then((m) => ({ default: m.DiagnosticPage })),
);
const PuzzlesPage = lazy(() =>
  import("./pages/PuzzlesPage").then((m) => ({ default: m.PuzzlesPage })),
);
const LessonsPage = lazy(() =>
  import("./pages/LessonsPage").then((m) => ({ default: m.LessonsPage })),
);
const PlayArenaPage = lazy(() =>
  import("./pages/PlayArenaPage").then((m) => ({ default: m.PlayArenaPage })),
);
const LabyrinthPage = lazy(() =>
  import("./pages/LabyrinthPage").then((m) => ({ default: m.LabyrinthPage })),
);
const EventsPage = lazy(() =>
  import("./pages/EventsPage").then((m) => ({ default: m.EventsPage })),
);
const ShopWardrobePage = lazy(() =>
  import("./pages/ShopWardrobePage").then((m) => ({
    default: m.ShopWardrobePage,
  })),
);
const ProfilePage = lazy(() =>
  import("./pages/ProfilePage").then((m) => ({ default: m.ProfilePage })),
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);

const RouteFallback: React.FC = () => (
  <div className="cq-muted" style={{ padding: 24, textAlign: "center" }}>
    Загрузка...
  </div>
);

export const App: React.FC = () => {
  const { initialized, profile, initApp } = useAppStore();

  useEffect(() => {
    initApp().then(() => contentCache.prewarmAll());
  }, [initApp]);

  if (!initialized || !profile) {
    return (
      <div
        style={{
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          background: "var(--bg-canvas)",
        }}
      >
        <div
          className="font-display"
          style={{
            fontSize: "1.4rem",
            fontWeight: 800,
            color: "var(--accent-primary)",
          }}
        >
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
        <Suspense fallback={<RouteFallback />}>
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
        </Suspense>
      </AppShell>
      <AiCuratorDrawer />
    </HashRouter>
  );
};

export default App;
