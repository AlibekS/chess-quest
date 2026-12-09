import { create } from 'zustand';
import { createDefaultProfile, db } from '../db/database';
import { ACHIEVEMENTS_CATALOG } from '../data/achievements';
import { SHOP_ITEMS, STARTER_OWNED_ITEM_IDS } from '../data/shopItems';
import {
  applyDailySoftCap,
  canRefundPurchase,
  getLevelFromXp,
} from '../modules/economy/EconomyEngine';
import { chessComToLichess } from '../modules/puzzles/glicko2';
import type {
  InventoryItem,
  Profile,
  Quest,
  ThemeId,
  UserSettings,
  WalletTransaction,
} from '../types/models';
import { syncWithGitHubGist } from '../services/syncService';
import { audioVfx } from '../services/audioVfxService';

export interface ToastNotice {
  id: string;
  title: string;
  subtitle?: string;
  kind: 'reward' | 'achievement' | 'info' | 'error';
}

interface AppState {
  profile: Profile | null;
  allProfiles: Profile[];
  ownedItemIds: Set<string>;
  inventoryRecords: InventoryItem[];
  toasts: ToastNotice[];
  previewTheme: ThemeId | null;
  previewExpiresAt: number | null;
  initialized: boolean;
  curatorOpen: boolean;
  curatorFen: string;
  curatorContext: string;

  initApp: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  switchProfile: (profileId: string) => Promise<void>;
  createNewLocalProfile: (name: string, startRating: number) => Promise<void>;
  updateProfilePatch: (patch: Partial<Profile>) => Promise<void>;
  updateSettings: (patch: Partial<UserSettings>) => Promise<void>;
  grantRewards: (opts: { xp?: number; coins?: number; reason: string; sourceRef?: string }) => Promise<{ awardedCoins: number; leveledUp: boolean }>;
  buyShopItem: (itemId: string) => Promise<{ ok: boolean; error?: string }>;
  refundLastPurchase: (itemId: string) => Promise<{ ok: boolean; error?: string }>;
  equipItem: (itemId: string) => Promise<void>;
  startThemePreview: (theme: ThemeId) => void;
  clearThemePreview: () => void;
  unlockAchievement: (achievementId: string, progressOverride?: number) => Promise<boolean>;
  incrementAchievementProgress: (achievementId: string, delta?: number) => Promise<void>;
  updateQuestProgress: (metric: Quest['metric'], delta?: number, theme?: string) => Promise<void>;
  pushToast: (toast: Omit<ToastNotice, 'id'>) => void;
  dismissToast: (id: string) => void;
  openCurator: (fen: string, context?: string) => void;
  closeCurator: () => void;
  triggerCloudSync: () => Promise<{ ok: boolean; message: string }>;
}

const ACTIVE_PROFILE_KEY = 'chessquest_active_profile_id';

function applyHtmlThemeAttributes(settings: UserSettings, previewTheme: ThemeId | null) {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  html.setAttribute('data-theme', previewTheme ?? settings.theme);
  html.setAttribute('data-board', settings.boardStyle);
  html.setAttribute('data-colorblind', String(settings.colorblindPalette));
  html.setAttribute('data-reduced-motion', String(settings.reducedMotion));
  html.style.setProperty('--text-scale', String(settings.textScale ?? 1));
}

async function seedStarterData(profile: Profile) {
  const existingInv = await db.inventory.where('userId').equals(profile.id).count();
  if (existingInv === 0) {
    const now = Date.now();
    await db.inventory.bulkPut(
      STARTER_OWNED_ITEM_IDS.map((itemId) => ({
        id: `${profile.id}:${itemId}`,
        userId: profile.id,
        itemId,
        acquiredAt: now,
        source: 'starter',
        spentCoins: 0,
      }))
    );
  }

  const existingRating = await db.skillRatings.get(`${profile.id}:overall`);
  if (!existingRating) {
    await db.skillRatings.put({
      id: `${profile.id}:overall`,
      userId: profile.id,
      skillId: 'overall',
      rating: chessComToLichess(profile.startRating, profile.settings.lichessOffset),
      rd: 130,
      volatility: 0.06,
      attempts: 0,
      successes: 0,
      updatedAt: Date.now(),
    });
  }

  const existingQuests = await db.quests.where('userId').equals(profile.id).count();
  if (existingQuests === 0) {
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);
    const weekEnd = Date.now() + 7 * 86400_000;
    const seedQuests: Quest[] = [
      {
        id: `${profile.id}:q-daily-1`,
        userId: profile.id,
        kind: 'daily',
        title: 'Острый взгляд',
        description: 'Решить 10 тактических задач в любом режиме',
        metric: 'puzzles_solved',
        target: 10,
        progress: 0,
        rewardCoins: 45,
        rewardXp: 80,
        completed: false,
        expiresAt: todayEnd.getTime(),
      },
      {
        id: `${profile.id}:q-daily-2`,
        userId: profile.id,
        kind: 'daily',
        title: 'Ступень вверх',
        description: 'Пройти 1 урок или интерактивную сцену на доске',
        metric: 'lessons_done',
        target: 1,
        progress: 0,
        rewardCoins: 35,
        rewardXp: 65,
        completed: false,
        expiresAt: todayEnd.getTime(),
      },
      {
        id: `${profile.id}:q-daily-3`,
        userId: profile.id,
        kind: 'daily',
        title: 'Спарринг-сессия',
        description: 'Сыграть 1 партию в Диагностике, Арене или Цейтнот-тренажёре',
        metric: 'games_played',
        target: 1,
        progress: 0,
        rewardCoins: 40,
        rewardXp: 70,
        completed: false,
        expiresAt: todayEnd.getTime(),
      },
      {
        id: `${profile.id}:q-weekly-1`,
        userId: profile.id,
        kind: 'weekly',
        title: 'Починить вилки и связки',
        description: 'Решить 35 задач в режиме «Авто» или «По темам»',
        metric: 'puzzles_solved',
        target: 35,
        progress: 0,
        rewardCoins: 140,
        rewardXp: 240,
        completed: false,
        expiresAt: weekEnd,
      },
      {
        id: `${profile.id}:q-weekly-2`,
        userId: profile.id,
        kind: 'weekly',
        title: 'Покоритель тумана',
        description: 'Пройти 6 комнат в Шахматном лабиринте',
        metric: 'labyrinth_rooms',
        target: 6,
        progress: 0,
        rewardCoins: 120,
        rewardXp: 200,
        completed: false,
        expiresAt: weekEnd,
      },
      {
        id: `${profile.id}:q-weekly-3`,
        userId: profile.id,
        kind: 'weekly',
        title: 'Штурм зимнего босса',
        description: 'Пройти 1 этап события «Зимняя шахматная ночь 2026»',
        metric: 'boss_stage',
        target: 1,
        progress: 0,
        rewardCoins: 160,
        rewardXp: 260,
        completed: false,
        expiresAt: weekEnd,
      },
      {
        id: `${profile.id}:q-story-act1`,
        userId: profile.id,
        kind: 'story',
        actNumber: 1,
        title: 'Путь героя · Акт I: Пробуждение сканера',
        description: 'Решите 15 задач и сыграйте хотя бы 1 партию диагностики против бота.',
        metric: 'puzzles_solved',
        target: 15,
        progress: 0,
        rewardCoins: 180,
        rewardXp: 300,
        completed: false,
      },
    ];
    await db.quests.bulkPut(seedQuests);
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  profile: null,
  allProfiles: [],
  ownedItemIds: new Set(STARTER_OWNED_ITEM_IDS),
  inventoryRecords: [],
  toasts: [],
  previewTheme: null,
  previewExpiresAt: null,
  initialized: false,
  curatorOpen: false,
  curatorFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  curatorContext: 'Свободный разбор позиции',

  initApp: async () => {
    let profiles = await db.profiles.toArray();
    if (profiles.length === 0) {
      const def = createDefaultProfile('Atallum', 'profile-atallum');
      await db.profiles.put(def);
      await seedStarterData(def);
      profiles = [def];
    }

    const savedId = typeof localStorage !== 'undefined' ? localStorage.getItem(ACTIVE_PROFILE_KEY) : null;
    let active = profiles.find((p) => p.id === savedId) ?? profiles[0];

    // Check daily streak update
    const today = new Date().toISOString().slice(0, 10);
    if (active.lastActiveDate !== today) {
      const prevDate = new Date(active.lastActiveDate);
      const currDate = new Date(today);
      const diffDays = Math.round((currDate.getTime() - prevDate.getTime()) / 86400_000);
      let newStreak = active.streakDays;
      let freezes = active.streakFreezes;
      if (diffDays === 1) {
        newStreak += 1;
      } else if (diffDays > 1 && freezes > 0) {
        freezes -= 1;
        newStreak += 1;
      } else if (diffDays > 1) {
        newStreak = 1;
      }
      active = {
        ...active,
        streakDays: newStreak,
        bestStreakDays: Math.max(active.bestStreakDays, newStreak),
        streakFreezes: freezes,
        lastActiveDate: today,
        updatedAt: Date.now(),
      };
      await db.profiles.put(active);
    }

    // One-time switch from the earlier defaults (synth wood, then Lichess SFX) to the classic Lichess set
    if (!active.settings.soundPackMigratedV3) {
      const oldDefault = active.settings.soundPack === 'tactical-wood' || active.settings.soundPack === 'lichess-sfx';
      active = {
        ...active,
        settings: {
          ...active.settings,
          soundPack: oldDefault ? 'lichess-standard' : active.settings.soundPack,
          soundPackMigratedV2: true,
          soundPackMigratedV3: true,
        },
        updatedAt: Date.now(),
      };
      await db.profiles.put(active);
      profiles = profiles.map((p) => (p.id === active.id ? active : p));
    }

    await seedStarterData(active);
    const inv = await db.inventory.where('userId').equals(active.id).toArray();
    const ownedIds = new Set(inv.filter((i) => !i.refunded).map((i) => i.itemId));
    for (const sid of STARTER_OWNED_ITEM_IDS) ownedIds.add(sid);

    applyHtmlThemeAttributes(active.settings, null);
    set({
      profile: active,
      allProfiles: profiles,
      ownedItemIds: ownedIds,
      inventoryRecords: inv.filter((i) => !i.refunded),
      initialized: true,
    });
  },

  refreshProfile: async () => {
    const activeId = get().profile?.id ?? 'profile-atallum';
    const profiles = await db.profiles.toArray();
    const active = profiles.find((p) => p.id === activeId) ?? profiles[0];
    if (!active) return;
    const inv = await db.inventory.where('userId').equals(active.id).toArray();
    const ownedIds = new Set(inv.filter((i) => !i.refunded).map((i) => i.itemId));
    for (const sid of STARTER_OWNED_ITEM_IDS) ownedIds.add(sid);
    applyHtmlThemeAttributes(active.settings, get().previewTheme);
    set({
      profile: active,
      allProfiles: profiles,
      ownedItemIds: ownedIds,
      inventoryRecords: inv.filter((i) => !i.refunded),
    });
  },

  switchProfile: async (profileId: string) => {
    const target = await db.profiles.get(profileId);
    if (!target) return;
    localStorage.setItem(ACTIVE_PROFILE_KEY, target.id);
    await seedStarterData(target);
    const inv = await db.inventory.where('userId').equals(target.id).toArray();
    const ownedIds = new Set(inv.filter((i) => !i.refunded).map((i) => i.itemId));
    for (const sid of STARTER_OWNED_ITEM_IDS) ownedIds.add(sid);
    applyHtmlThemeAttributes(target.settings, null);
    set({
      profile: target,
      ownedItemIds: ownedIds,
      inventoryRecords: inv.filter((i) => !i.refunded),
      previewTheme: null,
      previewExpiresAt: null,
    });
  },

  createNewLocalProfile: async (name: string, startRating: number) => {
    const id = `profile-${Date.now()}`;
    const p = createDefaultProfile(name.trim() || 'Игрок', id);
    p.startRating = startRating;
    await db.profiles.put(p);
    await seedStarterData(p);
    const profiles = await db.profiles.toArray();
    set({ allProfiles: profiles });
    await get().switchProfile(p.id);
  },

  updateProfilePatch: async (patch: Partial<Profile>) => {
    const cur = get().profile;
    if (!cur) return;
    const updated: Profile = { ...cur, ...patch, updatedAt: Date.now() };
    await db.profiles.put(updated);
    set({ profile: updated });
  },

  updateSettings: async (patch: Partial<UserSettings>) => {
    const cur = get().profile;
    if (!cur) return;
    const newSettings: UserSettings = { ...cur.settings, ...patch };
    const updated: Profile = { ...cur, settings: newSettings, updatedAt: Date.now() };
    await db.profiles.put(updated);
    applyHtmlThemeAttributes(newSettings, get().previewTheme);
    set({ profile: updated });
  },

  grantRewards: async ({ xp = 0, coins = 0, reason, sourceRef }) => {
    const cur = get().profile;
    if (!cur) return { awardedCoins: 0, leveledUp: false };

    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const todayTxs = await db.transactions
      .where('userId')
      .equals(cur.id)
      .filter((t) => t.type === 'earn' && t.ts >= dayStart.getTime())
      .toArray();
    const earnedToday = todayTxs.reduce((s, t) => s + t.amount, 0);

    const { awarded } = applyDailySoftCap(coins, earnedToday);
    const nextXp = cur.xp + Math.max(0, Math.round(xp));
    const levelInfo = getLevelFromXp(nextXp);
    const leveledUp = levelInfo.level > cur.level;

    if (awarded > 0) {
      const tx: WalletTransaction = {
        id: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        userId: cur.id,
        type: 'earn',
        amount: awarded,
        rawAmount: coins,
        reason,
        sourceRef,
        ts: Date.now(),
      };
      await db.transactions.put(tx);
    }

    const updated: Profile = {
      ...cur,
      xp: nextXp,
      level: levelInfo.level,
      coins: cur.coins + awarded,
      updatedAt: Date.now(),
    };
    await db.profiles.put(updated);
    set({ profile: updated });

    if (leveledUp) {
      audioVfx.playLevelUp(cur.settings.soundPack, cur.settings.soundVolume);
      get().pushToast({
        title: `Уровень ${levelInfo.level}! (${levelInfo.rankPiece} ${levelInfo.rankNameRu})`,
        subtitle: 'Открыт новый ранг профиля',
        kind: 'achievement',
      });
    }

    return { awardedCoins: awarded, leveledUp };
  },

  buyShopItem: async (itemId: string) => {
    const cur = get().profile;
    if (!cur) return { ok: false, error: 'Профиль не загружен' };
    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    if (!item) return { ok: false, error: 'Предмет не найден' };
    if (item.category !== 'consumable' && get().ownedItemIds.has(item.id)) {
      return { ok: false, error: 'Предмет уже в коллекции' };
    }
    if (cur.coins < item.price) {
      return { ok: false, error: `Недостаточно Знаний (нужно ${item.price})` };
    }

    const now = Date.now();
    const tx: WalletTransaction = {
      id: `tx-buy-${now}-${Math.random().toString(36).slice(2, 6)}`,
      userId: cur.id,
      type: 'spend',
      amount: item.price,
      reason: `Покупка: ${item.name}`,
      sourceRef: item.id,
      ts: now,
    };
    await db.transactions.put(tx);

    const updatedProfile: Profile = {
      ...cur,
      coins: cur.coins - item.price,
      streakFreezes: item.targetValue === 'streak_freeze' ? cur.streakFreezes + 1 : cur.streakFreezes,
      labyrinthKeys: item.targetValue === 'labyrinth_key' ? cur.labyrinthKeys + 1 : cur.labyrinthKeys,
      updatedAt: now,
    };
    await db.profiles.put(updatedProfile);

    if (item.category !== 'consumable') {
      const invRec: InventoryItem = {
        id: `${cur.id}:${item.id}`,
        userId: cur.id,
        itemId: item.id,
        acquiredAt: now,
        source: 'shop',
        spentCoins: item.price,
        refunded: false,
      };
      await db.inventory.put(invRec);
    }

    await get().refreshProfile();
    await get().incrementAchievementProgress('ach-shop-3', 1);
    audioVfx.playSuccess(cur.settings.soundPack, cur.settings.soundVolume);
    get().pushToast({
      title: `Куплено: ${item.name}`,
      subtitle: item.category === 'consumable' ? 'Добавлено в инвентарь' : 'Теперь можно надеть в Гардеробе!',
      kind: 'reward',
    });

    if (item.category !== 'consumable') {
      await get().equipItem(item.id);
    }
    return { ok: true };
  },

  refundLastPurchase: async (itemId: string) => {
    const cur = get().profile;
    if (!cur) return { ok: false, error: 'Нет профиля' };
    const inv = await db.inventory.get(`${cur.id}:${itemId}`);
    if (!inv || inv.refunded || inv.spentCoins <= 0) {
      return { ok: false, error: 'Возврат недоступен' };
    }
    if (!canRefundPurchase(inv.acquiredAt)) {
      return { ok: false, error: 'Окно возврата (10 минут) уже истекло' };
    }

    const now = Date.now();
    await db.inventory.put({ ...inv, refunded: true });
    await db.transactions.put({
      id: `tx-ref-${now}`,
      userId: cur.id,
      type: 'refund',
      amount: inv.spentCoins,
      reason: `Возврат покупки`,
      sourceRef: itemId,
      ts: now,
    });

    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    const nextSettings = { ...cur.settings };
    if (item?.category === 'theme' && nextSettings.theme === item.targetValue) nextSettings.theme = 'neon-chess';
    if (item?.category === 'pieceSet' && nextSettings.pieceSet === item.targetValue) nextSettings.pieceSet = 'tournament';
    if (item?.category === 'boardStyle' && nextSettings.boardStyle === item.targetValue) nextSettings.boardStyle = 'obsidian';

    await db.profiles.put({
      ...cur,
      coins: cur.coins + inv.spentCoins,
      settings: nextSettings,
      updatedAt: now,
    });
    await get().refreshProfile();
    get().pushToast({ title: `Возвращено ${inv.spentCoins} Знаний`, kind: 'info' });
    return { ok: true };
  },

  equipItem: async (itemId: string) => {
    const cur = get().profile;
    if (!cur) return;
    const item = SHOP_ITEMS.find((i) => i.id === itemId);
    if (!item) return;

    if (item.category === 'theme') {
      await get().updateSettings({ theme: item.targetValue as ThemeId });
    } else if (item.category === 'pieceSet') {
      await get().updateSettings({ pieceSet: item.targetValue as UserSettings['pieceSet'] });
    } else if (item.category === 'boardStyle') {
      await get().updateSettings({ boardStyle: item.targetValue as UserSettings['boardStyle'] });
    } else if (item.category === 'moveEffect') {
      await get().updateSettings({ moveEffect: item.targetValue as UserSettings['moveEffect'] });
    } else if (item.category === 'soundPack') {
      await get().updateSettings({ soundPack: item.targetValue as UserSettings['soundPack'] });
    } else if (item.category === 'frame') {
      await get().updateProfilePatch({ equippedFrameId: item.targetValue });
    } else if (item.category === 'title') {
      await get().updateProfilePatch({ equippedTitle: item.targetValue });
    }
  },

  startThemePreview: (theme: ThemeId) => {
    const cur = get().profile;
    if (!cur) return;
    const expires = Date.now() + 30_000;
    applyHtmlThemeAttributes(cur.settings, theme);
    set({ previewTheme: theme, previewExpiresAt: expires });
    setTimeout(() => {
      if (get().previewExpiresAt === expires) {
        get().clearThemePreview();
      }
    }, 30_100);
  },

  clearThemePreview: () => {
    const cur = get().profile;
    if (cur) applyHtmlThemeAttributes(cur.settings, null);
    set({ previewTheme: null, previewExpiresAt: null });
  },

  unlockAchievement: async (achievementId: string, progressOverride?: number) => {
    const cur = get().profile;
    if (!cur) return false;
    const ach = ACHIEVEMENTS_CATALOG.find((a) => a.id === achievementId);
    if (!ach) return false;

    const key = `${cur.id}:${achievementId}`;
    const prev = await db.achievements.get(key);
    if (prev?.unlocked) return false;

    await db.achievements.put({
      id: key,
      userId: cur.id,
      achievementId,
      progress: progressOverride ?? ach.target,
      unlocked: true,
      unlockedAt: Date.now(),
    });

    if (ach.rewardItemId) {
      await db.inventory.put({
        id: `${cur.id}:${ach.rewardItemId}`,
        userId: cur.id,
        itemId: ach.rewardItemId,
        acquiredAt: Date.now(),
        source: 'achievement',
        spentCoins: 0,
      });
    }

    await get().grantRewards({
      coins: ach.rewardCoins,
      xp: 45,
      reason: `Достижение: ${ach.title}`,
      sourceRef: ach.id,
    });
    audioVfx.playLevelUp(cur.settings.soundPack, cur.settings.soundVolume);
    get().pushToast({
      title: `Ачивка: ${ach.title}`,
      subtitle: `+${ach.rewardCoins} Знаний`,
      kind: 'achievement',
    });
    await get().refreshProfile();
    return true;
  },

  incrementAchievementProgress: async (achievementId: string, delta = 1) => {
    const cur = get().profile;
    if (!cur) return;
    const ach = ACHIEVEMENTS_CATALOG.find((a) => a.id === achievementId);
    if (!ach) return;
    const key = `${cur.id}:${achievementId}`;
    const prev = await db.achievements.get(key);
    if (prev?.unlocked) return;

    const nextProgress = (prev?.progress ?? 0) + delta;
    if (nextProgress >= ach.target) {
      await get().unlockAchievement(achievementId, nextProgress);
    } else {
      await db.achievements.put({
        id: key,
        userId: cur.id,
        achievementId,
        progress: nextProgress,
        unlocked: false,
      });
    }
  },

  updateQuestProgress: async (metric, delta = 1, theme) => {
    const cur = get().profile;
    if (!cur) return;
    const activeQuests = await db.quests
      .where('userId')
      .equals(cur.id)
      .filter((q) => !q.completed && q.metric === metric)
      .toArray();

    for (const q of activeQuests) {
      if (q.themeFilter && theme && q.themeFilter !== theme) continue;
      const next = Math.min(q.target, q.progress + delta);
      const completed = next >= q.target;
      await db.quests.put({ ...q, progress: next, completed });
      if (completed) {
        await get().grantRewards({
          coins: q.rewardCoins,
          xp: q.rewardXp,
          reason: `Квест: ${q.title}`,
          sourceRef: q.id,
        });
        get().pushToast({
          title: `Квест выполнен: ${q.title}`,
          subtitle: `+${q.rewardCoins} Знаний · +${q.rewardXp} XP`,
          kind: 'reward',
        });
      }
    }
  },

  pushToast: (toast) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 4400);
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  openCurator: (fen, context = 'Разбор текущей позиции') => {
    set({ curatorOpen: true, curatorFen: fen, curatorContext: context });
  },

  closeCurator: () => {
    set({ curatorOpen: false });
  },

  triggerCloudSync: async () => {
    const cur = get().profile;
    if (!cur?.settings.githubGistToken) {
      return { ok: false, message: 'Вставьте GitHub Token (gist) в Настройках' };
    }
    try {
      const res = await syncWithGitHubGist(cur.id, cur.settings.githubGistToken, cur.settings.githubGistId);
      await get().refreshProfile();
      get().pushToast({ title: 'Синхронизация ПК ↔ iPhone', subtitle: res.summary, kind: 'info' });
      return { ok: true, message: res.summary };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка сети';
      return { ok: false, message: msg };
    }
  },
}));
