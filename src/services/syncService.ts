import { db } from '../db/database';
import type { Profile, ProfileSnapshot } from '../types/models';

export const SCHEMA_VERSION = 1;
const GIST_FILENAME = 'chessquest-profile-sync.json';

export async function exportProfileSnapshot(userId: string): Promise<ProfileSnapshot> {
  const profile = await db.profiles.get(userId);
  if (!profile) throw new Error('Профиль не найден');

  // Strip local-only secrets before exporting/syncing to avoid accidental leaks in backup JSONs
  const sanitizedProfile = {
    ...profile,
    settings: {
      ...profile.settings,
      geminiApiKey: undefined,
      anthropicApiKey: undefined,
      githubGistToken: undefined,
    },
  };

  const [
    skillRatings,
    puzzleAttempts,
    srsCards,
    games,
    diagnostics,
    lessonProgress,
    stepExams,
    transactions,
    inventory,
    achievements,
    quests,
    labyrinthRuns,
    eventsProgress,
    customLessons,
  ] = await Promise.all([
    db.skillRatings.where('userId').equals(userId).toArray(),
    db.puzzleAttempts.where('userId').equals(userId).toArray(),
    db.srsCards.where('userId').equals(userId).toArray(),
    db.games.where('userId').equals(userId).toArray(),
    db.diagnostics.where('userId').equals(userId).toArray(),
    db.lessonProgress.where('userId').equals(userId).toArray(),
    db.stepExams.where('userId').equals(userId).toArray(),
    db.transactions.where('userId').equals(userId).toArray(),
    db.inventory.where('userId').equals(userId).toArray(),
    db.achievements.where('userId').equals(userId).toArray(),
    db.quests.where('userId').equals(userId).toArray(),
    db.labyrinthRuns.where('userId').equals(userId).toArray(),
    db.eventsProgress.where('userId').equals(userId).toArray(),
    db.customLessons.toArray(),
  ]);

  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: Date.now(),
    profile: sanitizedProfile,
    skillRatings,
    puzzleAttempts,
    srsCards,
    games,
    diagnostics,
    lessonProgress,
    stepExams,
    transactions,
    inventory,
    achievements,
    quests,
    labyrinthRuns,
    eventsProgress,
    customLessons,
  };
}

function mergeById<T extends { id: string; updatedAt?: number; ts?: number }>(
  local: T[],
  remote: T[]
): T[] {
  const map = new Map<string, T>();
  for (const item of local) map.set(item.id, item);
  for (const item of remote) {
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, item);
    } else {
      const prevTs = prev.updatedAt ?? prev.ts ?? 0;
      const itemTs = item.updatedAt ?? item.ts ?? 0;
      if (itemTs >= prevTs) {
        map.set(item.id, item);
      }
    }
  }
  return Array.from(map.values());
}

export function mergeSnapshots(local: ProfileSnapshot, remote: ProfileSnapshot): ProfileSnapshot {
  const newestProfile =
    remote.profile.updatedAt > local.profile.updatedAt ? remote.profile : local.profile;
  const mergedTransactions = mergeById(local.transactions, remote.transactions);
  const computedCoins = mergedTransactions.reduce((acc, tx) => {
    if (tx.type === 'earn' || tx.type === 'refund') return acc + tx.amount;
    if (tx.type === 'spend') return acc - tx.amount;
    return acc;
  }, 120);

  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: Date.now(),
    profile: {
      ...newestProfile,
      xp: Math.max(local.profile.xp, remote.profile.xp),
      level: Math.max(local.profile.level, remote.profile.level),
      coins: mergedTransactions.length > 0 ? Math.max(0, computedCoins) : Math.max(local.profile.coins, remote.profile.coins),
      bestStreakDays: Math.max(local.profile.bestStreakDays, remote.profile.bestStreakDays),
      introCompleted: local.profile.introCompleted || remote.profile.introCompleted,
      updatedAt: Date.now(),
    },
    skillRatings: mergeById(local.skillRatings, remote.skillRatings),
    puzzleAttempts: mergeById(local.puzzleAttempts, remote.puzzleAttempts),
    srsCards: mergeById(local.srsCards, remote.srsCards),
    games: mergeById(local.games, remote.games),
    diagnostics: mergeById(
      local.diagnostics.map((d) => ({ ...d, updatedAt: d.completedAt ?? d.createdAt })),
      remote.diagnostics.map((d) => ({ ...d, updatedAt: d.completedAt ?? d.createdAt }))
    ),
    lessonProgress: mergeById(local.lessonProgress, remote.lessonProgress),
    stepExams: mergeById(
      local.stepExams.map((e) => ({ ...e, updatedAt: e.completedAt ?? 0 })),
      remote.stepExams.map((e) => ({ ...e, updatedAt: e.completedAt ?? 0 }))
    ),
    transactions: mergedTransactions,
    inventory: mergeById(
      local.inventory.map((i) => ({ ...i, updatedAt: i.acquiredAt })),
      remote.inventory.map((i) => ({ ...i, updatedAt: i.acquiredAt }))
    ),
    achievements: mergeById(
      local.achievements.map((a) => ({ ...a, updatedAt: a.unlockedAt ?? 0 })),
      remote.achievements.map((a) => ({ ...a, updatedAt: a.unlockedAt ?? 0 }))
    ),
    quests: mergeById(local.quests, remote.quests),
    labyrinthRuns: mergeById(local.labyrinthRuns, remote.labyrinthRuns),
    eventsProgress: mergeById(local.eventsProgress, remote.eventsProgress),
    customLessons: mergeById(local.customLessons, remote.customLessons),
  };
}

export async function importProfileSnapshot(snapshot: ProfileSnapshot, preserveLocalSecrets = true): Promise<Profile> {
  if (!snapshot || typeof snapshot.schemaVersion !== 'number' || !snapshot.profile?.id) {
    throw new Error('Некорректный формат файла резервной копии ChessQuest');
  }
  const userId = snapshot.profile.id;
  const existing = await db.profiles.get(userId);
  const mergedProfile: Profile = {
    ...snapshot.profile,
    settings: {
      ...snapshot.profile.settings,
      geminiApiKey: preserveLocalSecrets ? existing?.settings?.geminiApiKey : snapshot.profile.settings.geminiApiKey,
      anthropicApiKey: preserveLocalSecrets ? existing?.settings?.anthropicApiKey : snapshot.profile.settings.anthropicApiKey,
      githubGistToken: preserveLocalSecrets ? existing?.settings?.githubGistToken : snapshot.profile.settings.githubGistToken,
      githubGistId: existing?.settings?.githubGistId ?? snapshot.profile.settings.githubGistId,
    },
  };

  await db.transaction(
    'rw',
    [
      db.profiles,
      db.skillRatings,
      db.puzzleAttempts,
      db.srsCards,
      db.games,
      db.diagnostics,
      db.lessonProgress,
      db.stepExams,
      db.transactions,
      db.inventory,
      db.achievements,
      db.quests,
      db.labyrinthRuns,
      db.eventsProgress,
      db.customLessons,
    ],
    async () => {
      await db.profiles.put(mergedProfile);
      if (snapshot.skillRatings.length) await db.skillRatings.bulkPut(snapshot.skillRatings);
      if (snapshot.puzzleAttempts.length) await db.puzzleAttempts.bulkPut(snapshot.puzzleAttempts);
      if (snapshot.srsCards.length) await db.srsCards.bulkPut(snapshot.srsCards);
      if (snapshot.games.length) await db.games.bulkPut(snapshot.games);
      if (snapshot.diagnostics.length) await db.diagnostics.bulkPut(snapshot.diagnostics);
      if (snapshot.lessonProgress.length) await db.lessonProgress.bulkPut(snapshot.lessonProgress);
      if (snapshot.stepExams.length) await db.stepExams.bulkPut(snapshot.stepExams);
      if (snapshot.transactions.length) await db.transactions.bulkPut(snapshot.transactions);
      if (snapshot.inventory.length) await db.inventory.bulkPut(snapshot.inventory);
      if (snapshot.achievements.length) await db.achievements.bulkPut(snapshot.achievements);
      if (snapshot.quests.length) await db.quests.bulkPut(snapshot.quests);
      if (snapshot.labyrinthRuns.length) await db.labyrinthRuns.bulkPut(snapshot.labyrinthRuns);
      if (snapshot.eventsProgress.length) await db.eventsProgress.bulkPut(snapshot.eventsProgress);
      if (snapshot.customLessons?.length) await db.customLessons.bulkPut(snapshot.customLessons);
    }
  );
  return mergedProfile;
}

export async function syncWithGitHubGist(userId: string, token: string, knownGistId?: string): Promise<{
  gistId: string;
  mergedAt: number;
  summary: string;
}> {
  const headers = {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };

  let gistId = knownGistId;
  let remoteSnapshot: ProfileSnapshot | null = null;

  if (!gistId) {
    const listRes = await fetch('https://api.github.com/gists?per_page=30', { headers });
    if (!listRes.ok) throw new Error(`GitHub API error (${listRes.status})`);
    const gists = (await listRes.json()) as Array<{ id: string; files: Record<string, unknown> }>;
    const found = gists.find((g) => Boolean(g.files?.[GIST_FILENAME]));
    if (found) gistId = found.id;
  }

  if (gistId) {
    const getRes = await fetch(`https://api.github.com/gists/${gistId}`, { headers });
    if (getRes.ok) {
      const gistData = (await getRes.json()) as {
        files?: Record<string, { content?: string; raw_url?: string }>;
      };
      const fileEntry = gistData.files?.[GIST_FILENAME];
      if (fileEntry?.content) {
        remoteSnapshot = JSON.parse(fileEntry.content) as ProfileSnapshot;
      }
    } else if (getRes.status === 404) {
      gistId = undefined;
    }
  }

  const localSnapshot = await exportProfileSnapshot(userId);
  const finalSnapshot = remoteSnapshot ? mergeSnapshots(localSnapshot, remoteSnapshot) : localSnapshot;

  if (remoteSnapshot) {
    await importProfileSnapshot(finalSnapshot, true);
  }

  const bodyPayload = {
    description: 'ChessQuest PC <-> iPhone 14 Cloud Profile Sync',
    public: false,
    files: {
      [GIST_FILENAME]: {
        content: JSON.stringify(finalSnapshot),
      },
    },
  };

  if (gistId) {
    const patchRes = await fetch(`https://api.github.com/gists/${gistId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(bodyPayload),
    });
    if (!patchRes.ok) throw new Error(`Не удалось обновить Gist (${patchRes.status})`);
  } else {
    const createRes = await fetch('https://api.github.com/gists', {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyPayload),
    });
    if (!createRes.ok) throw new Error(`Не удалось создать Gist (${createRes.status})`);
    const created = (await createRes.json()) as { id: string };
    gistId = created.id;
  }

  const localProf = await db.profiles.get(userId);
  if (localProf) {
    await db.profiles.put({
      ...localProf,
      settings: {
        ...localProf.settings,
        githubGistId: gistId,
        lastSyncAt: Date.now(),
      },
      updatedAt: Date.now(),
    });
  }

  return {
    gistId: gistId!,
    mergedAt: Date.now(),
    summary: remoteSnapshot
      ? `Синхронизировано: ${finalSnapshot.puzzleAttempts.length} задач, ${finalSnapshot.games.length} партий, ${finalSnapshot.profile.coins} Знаний`
      : `Создана облачная копия в приватном Gist (${finalSnapshot.puzzleAttempts.length} задач)`,
  };
}
