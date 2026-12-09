import React, { useState } from 'react';
import {
  Cloud,
  Download,
  HardDriveDownload,
  Key,
  Palette,
  RefreshCw,
  Upload,
  UserPlus,
  Volume2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { SoundPackId, ThemeId, UserSettings, VideoPlayerMode } from '../types/models';
import { exportProfileSnapshot, importProfileSnapshot } from '../services/syncService';
import { puzzleRepo } from '../modules/puzzles/PuzzleRepository';
import { SHOP_ITEMS } from '../data/shopItems';

const SOUND_PACK_OPTIONS: { value: SoundPackId; label: string }[] = [
  { value: 'lichess-standard', label: 'Lichess Стандарт (классика, загружается из сети один раз)' },
  { value: 'lichess-sfx', label: 'Lichess SFX' },
  { value: 'lichess-piano', label: 'Lichess Piano' },
  { value: 'lichess-nes', label: 'Lichess NES (8-бит)' },
  { value: 'tactical-wood', label: 'Деревянная доска (синтез)' },
  { value: 'crystal-synth', label: 'Кристальный синтезатор' },
  { value: 'retro-8bit', label: '8-бит Аркада' },
  { value: 'muted', label: 'Без звука' },
];

const THEMES: { id: ThemeId; name: string }[] = [
  { id: 'neon-chess', name: 'Obsidian Tactics (Neon)' },
  { id: 'classic-wood', name: 'Grandmaster Club (Дерево)' },
  { id: 'winter-ice', name: 'Зимний вечер 2026' },
  { id: 'sakura', name: 'Kyoto Dojo (Sakura)' },
  { id: 'minimal-light', name: 'Светлая турнирная' },
  { id: 'retro-pixel', name: '8-Bit Цитадель' },
];

export const SettingsPage: React.FC = () => {
  const {
    profile,
    allProfiles,
    switchProfile,
    createNewLocalProfile,
    updateSettings,
    updateProfilePatch,
    triggerCloudSync,
    refreshProfile,
    pushToast,
    incrementAchievementProgress,
    ownedItemIds,
  } = useAppStore();

  /** A pack sold in the shop is only selectable once bought; 'muted' and packs without a shop item are always free */
  const soundPackOwned = (pack: SoundPackId) => {
    const item = SHOP_ITEMS.find((i) => i.category === 'soundPack' && i.targetValue === pack);
    return !item || ownedItemIds.has(item.id);
  };

  const [newProfileName, setNewProfileName] = useState('');
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [cacheProgress, setCacheProgress] = useState<string | null>(null);

  if (!profile) return null;

  const handleExportJson = async () => {
    const snap = await exportProfileSnapshot(profile.id);
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chessquest-${profile.displayName}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await importProfileSnapshot(parsed, true);
      await refreshProfile();
      pushToast({ title: 'Профиль восстановлен из JSON!', kind: 'reward' });
    } catch (err) {
      pushToast({ title: 'Ошибка импорта JSON', subtitle: String(err), kind: 'error' });
    }
  };

  const handlePrefetchOffline = async () => {
    setCacheProgress('Загрузка 0%...');
    await puzzleRepo.prefetchAllShards((done, total) => {
      setCacheProgress(`Загружено в кэш браузера: ${done} / ${total} шардов`);
    });
    setCacheProgress('Готово! Все 212 000 задач доступны офлайн на этом устройстве.');
    pushToast({ title: 'База задач сохранена офлайн', kind: 'reward' });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <span className="cq-badge cq-badge-accent">Темы · VoT · GitHub Gist Sync · PWA</span>
        <h1 className="cq-title-xl" style={{ marginTop: 6 }}>Настройки и Синхронизация</h1>
      </div>

      {/* Appearance & Accessibility */}
      <div className="cq-grid-2">
        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Palette size={18} color="var(--accent-primary)" />
            <h3 className="cq-title-md">Оформление и Доступность</h3>
          </div>
          <div>
            <label style={{ fontSize: '0.8rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>Тема интерфейса</label>
            <select
              className="cq-select"
              value={profile.settings.theme}
              onChange={(e) => {
                updateSettings({ theme: e.target.value as ThemeId });
                incrementAchievementProgress('ach-theme-all', 1);
              }}
            >
              {THEMES.map((th) => (
                <option key={th.id} value={th.id}>{th.name}</option>
              ))}
            </select>
          </div>
          <div className="cq-grid-2">
            <div>
              <label style={{ fontSize: '0.8rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>Язык интерфейса</label>
              <select
                className="cq-select"
                value={profile.locale}
                onChange={(e) => updateProfilePatch({ locale: e.target.value as 'ru' | 'en' })}
              >
                <option value="ru">Русский (по умолчанию)</option>
                <option value="en">English</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize: '0.8rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>Размер текста</label>
              <select
                className="cq-select"
                value={profile.settings.textScale}
                onChange={(e) => updateSettings({ textScale: Number(e.target.value) as 0.95 | 1 | 1.1 })}
              >
                <option value={0.95}>Компактный (95%)</option>
                <option value={1}>Стандартный (100%)</option>
                <option value={1.1}>Крупный (110%)</option>
              </select>
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={profile.settings.reducedMotion}
              onChange={(e) => updateSettings({ reducedMotion: e.target.checked })}
            />
            Меньше анимаций (экономия батареи iPhone)
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={profile.settings.colorblindPalette}
              onChange={(e) => updateSettings({ colorblindPalette: e.target.checked })}
            />
            Контрастная палитра доски для дальтоников
          </label>
        </div>

        {/* Sound & Rating Calibration */}
        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Volume2 size={18} color="var(--accent-gold)" />
            <h3 className="cq-title-md">Звук и Калибровка рейтинга</h3>
          </div>
          <div>
            <label style={{ fontSize: '0.8rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>Звуковой пакет</label>
            <select
              className="cq-select"
              value={profile.settings.soundPack}
              onChange={(e) => updateSettings({ soundPack: e.target.value as SoundPackId })}
            >
              {SOUND_PACK_OPTIONS.map((o) => {
                const owned = soundPackOwned(o.value);
                return (
                  <option key={o.value} value={o.value} disabled={!owned && o.value !== profile.settings.soundPack}>
                    {owned ? o.label : `${o.label} — в магазине`}
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label style={{ fontSize: '0.8rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>
              Громкость ({Math.round(profile.settings.soundVolume * 100)}%)
            </label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={profile.settings.soundVolume}
              onChange={(e) => updateSettings({ soundVolume: Number(e.target.value) })}
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <label style={{ fontSize: '0.8rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>
              Поправка шкалы Chess.com → Lichess (+{profile.settings.lichessOffset})
            </label>
            <input
              type="number"
              className="cq-input mono"
              value={profile.settings.lichessOffset}
              onChange={(e) => updateSettings({ lichessOffset: Number(e.target.value) })}
            />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={profile.settings.hideEasyMatesAbove1000}
              onChange={(e) => updateSettings({ hideEasyMatesAbove1000: e.target.checked })}
            />
            Скрывать маты в 1–2 хода при рейтинге выше 1000
          </label>
        </div>
      </div>

      {/* VoT TamperMonkey Compatibility Guide */}
      <div className="cq-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 className="cq-title-md">Совместимость видеоплеера с TamperMonkey VoT (Voice Over Translation)</h3>
        <div>
          <label style={{ fontSize: '0.8rem', fontWeight: 700, display: 'block', marginBottom: 4 }}>Режим воспроизведения уроков</label>
          <select
            className="cq-select"
            style={{ maxWidth: 380 }}
            value={profile.settings.playerMode}
            onChange={(e) => updateSettings({ playerMode: e.target.value as VideoPlayerMode })}
          >
            <option value="embed">Режим A: Встроенный YouTube Embed (без оверлеев и sandbox)</option>
            <option value="youtube_tab">Режим B: Запасной — открывать YouTube в новой вкладке для VoT</option>
            <option value="html5">Режим C: HTML5 Video (прямые видеофайлы)</option>
          </select>
        </div>
        <div className="cq-card" style={{ background: 'var(--bg-surface-2)', fontSize: '0.84rem', lineHeight: 1.55 }}>
          <strong>Как работает VoT в ChessQuest на ПК:</strong> движок Stockfish работает в однопоточном WASM (без COOP/COEP-изоляции), а плеер
          YouTube не использует <code>sandbox</code> и не перекрывается прозрачными слоями. Если скрипт VoT в TamperMonkey по умолчанию
          настроен только на <code>youtube.com</code>, добавь в его пользовательские включения (User includes / <code>@match</code>):{' '}
          <code className="mono">https://www.youtube.com/embed/*</code> и <code className="mono">https://alibeks.github.io/chess-quest/*</code>.
          На iPhone 14 используй вкладку <strong>«Доска (RU · iPhone)»</strong> внутри каждого урока!
        </div>
      </div>

      {/* PC <-> iPhone 14 Cloud Sync + Gemini API */}
      <div className="cq-grid-2">
        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Cloud size={18} color="var(--accent-primary)" />
            <h3 className="cq-title-md">Синхронизация ПК ↔ iPhone 14 (GitHub Gist)</h3>
          </div>
          <p className="cq-muted" style={{ fontSize: '0.82rem' }}>
            Создай Personal Access Token на GitHub только со скоупом <code>gist</code> и вставь на ПК и на iPhone 14 — прогресс объединится
            в приватный Gist без потери ни одной решённой задачи.
          </p>
          <input
            type="password"
            className="cq-input mono"
            value={profile.settings.githubGistToken ?? ''}
            onChange={(e) => updateSettings({ githubGistToken: e.target.value })}
            placeholder="ghp_... (хранится только локально в этом браузере)"
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="cq-btn cq-btn-primary cq-btn-sm"
              disabled={syncing}
              onClick={async () => {
                setSyncing(true);
                const res = await triggerCloudSync();
                setSyncMsg(res.message);
                setSyncing(false);
              }}
            >
              <RefreshCw size={14} /> {syncing ? 'Синхронизация...' : 'Синхронизировать сейчас'}
            </button>
            <button type="button" className="cq-btn cq-btn-sm" onClick={handleExportJson}>
              <Download size={14} /> Экспорт JSON
            </button>
            <label className="cq-btn cq-btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={14} /> Импорт JSON
              <input type="file" accept=".json" onChange={handleImportJson} style={{ display: 'none' }} />
            </label>
          </div>
          {syncMsg && <div style={{ fontSize: '0.8rem', color: 'var(--accent-emerald)' }}>{syncMsg}</div>}
        </div>

        <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Key size={18} color="var(--accent-gold)" />
            <h3 className="cq-title-md">ИИ-Куратор и Офлайн-кэш</h3>
          </div>
          <p className="cq-muted" style={{ fontSize: '0.82rem' }}>
            Ключи хранятся только локально в этом браузере и не попадают в облачную синхронизацию. Без ключей куратор
            объясняет позицию сам по расчётам Stockfish 19.
          </p>
          <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>Кто объясняет позицию</label>
          <select
            className="cq-select"
            value={profile.settings.curatorProvider ?? 'auto'}
            onChange={(e) => updateSettings({ curatorProvider: e.target.value as UserSettings['curatorProvider'] })}
          >
            <option value="auto">Авто (Claude → Gemini → локально)</option>
            <option value="claude">Claude (Anthropic)</option>
            <option value="gemini">Gemini (Google)</option>
            <option value="local">Только локальный разбор</option>
          </select>
          <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>Ключ Claude API (console.anthropic.com)</label>
          <input
            type="password"
            className="cq-input mono"
            autoComplete="off"
            value={profile.settings.anthropicApiKey ?? ''}
            onChange={(e) => updateSettings({ anthropicApiKey: e.target.value })}
            placeholder="sk-ant-... (ключ Claude API)"
          />
          <label style={{ fontSize: '0.8rem', fontWeight: 700 }}>Ключ Gemini API (Google AI Studio)</label>
          <input
            type="password"
            className="cq-input mono"
            autoComplete="off"
            value={profile.settings.geminiApiKey ?? ''}
            onChange={(e) => updateSettings({ geminiApiKey: e.target.value })}
            placeholder="AIzaSy... (ключ Gemini API)"
          />
          <button type="button" className="cq-btn cq-btn-sm" onClick={handlePrefetchOffline}>
            <HardDriveDownload size={14} /> Скачать всю базу 212k задач офлайн (для iPhone PWA)
          </button>
          {cacheProgress && <div style={{ fontSize: '0.8rem', color: 'var(--accent-primary)' }}>{cacheProgress}</div>}
        </div>
      </div>

      {/* Multi-Profile Switcher */}
      <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 className="cq-title-md">Локальные профили</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {allProfiles.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`cq-btn cq-btn-sm ${p.id === profile.id ? 'cq-btn-primary' : ''}`}
              onClick={() => switchProfile(p.id)}
            >
              {p.displayName} (Ур.{p.level})
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, maxWidth: 420 }}>
          <input
            className="cq-input"
            value={newProfileName}
            onChange={(e) => setNewProfileName(e.target.value)}
            placeholder="Имя нового локального профиля"
          />
          <button
            type="button"
            className="cq-btn cq-btn-sm"
            onClick={async () => {
              if (!newProfileName.trim()) return;
              await createNewLocalProfile(newProfileName, 1500);
              setNewProfileName('');
            }}
          >
            <UserPlus size={14} /> Создать
          </button>
        </div>
      </div>
    </div>
  );
};
