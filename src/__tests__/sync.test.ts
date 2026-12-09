import { describe, expect, it } from 'vitest';
import { createDefaultProfile } from '../db/database';
import { mergeSnapshots, SCHEMA_VERSION } from '../services/syncService';
import type { ProfileSnapshot } from '../types/models';

describe('Cross-Device Sync Snapshot Merging (PC <-> iPhone 14)', () => {
  it('merges puzzle attempts and wallet ledger deterministically without losing progress', () => {
    const profA = createDefaultProfile('Atallum', 'p1');
    profA.xp = 400;
    const profB = { ...profA, xp: 650, updatedAt: profA.updatedAt + 5000 };

    const snapPc: ProfileSnapshot = {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: 1000,
      profile: profA,
      skillRatings: [],
      puzzleAttempts: [
        {
          id: 'att-pc-1',
          userId: 'p1',
          puzzleId: 'pz1',
          mode: 'auto',
          solved: true,
          hintsUsed: 0,
          timeMs: 4000,
          ratingBefore: 1835,
          ratingAfter: 1850,
          themes: ['fork'],
          ts: 1000,
        },
      ],
      srsCards: [],
      games: [],
      diagnostics: [],
      lessonProgress: [],
      stepExams: [],
      transactions: [{ id: 'tx-pc', userId: 'p1', type: 'earn', amount: 20, reason: 'pc', ts: 1000 }],
      inventory: [],
      achievements: [],
      quests: [],
      labyrinthRuns: [],
      eventsProgress: [],
      customLessons: [],
    };

    const snapIphone: ProfileSnapshot = {
      ...snapPc,
      exportedAt: 2000,
      profile: profB,
      puzzleAttempts: [
        {
          id: 'att-ios-1',
          userId: 'p1',
          puzzleId: 'pz2',
          mode: 'storm',
          solved: true,
          hintsUsed: 0,
          timeMs: 3200,
          ratingBefore: 1850,
          ratingAfter: 1865,
          themes: ['pin'],
          ts: 2000,
        },
      ],
      transactions: [{ id: 'tx-ios', userId: 'p1', type: 'earn', amount: 35, reason: 'ios', ts: 2000 }],
    };

    const merged = mergeSnapshots(snapPc, snapIphone);
    expect(merged.puzzleAttempts).toHaveLength(2);
    expect(merged.transactions).toHaveLength(2);
    expect(merged.profile.xp).toBe(650);
    // Starter 120 + 20 + 35 = 175
    expect(merged.profile.coins).toBe(175);
  });
});
