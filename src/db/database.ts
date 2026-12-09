import Dexie, { type Table } from 'dexie';
import type {
  DiagnosticSession,
  EventProgressRecord,
  ExternalRatingSnapshot,
  GameRecord,
  InventoryItem,
  LabyrinthRun,
  Lesson,
  LessonProgress,
  Profile,
  PuzzleAttempt,
  Quest,
  SkillRating,
  SpacedRepetitionCard,
  StepExamProgress,
  UserAchievement,
  WalletTransaction,
} from '../types/models';

export class ChessQuestDB extends Dexie {
  profiles!: Table<Profile, string>;
  skillRatings!: Table<SkillRating, string>;
  puzzleAttempts!: Table<PuzzleAttempt, string>;
  srsCards!: Table<SpacedRepetitionCard, string>;
  games!: Table<GameRecord, string>;
  diagnostics!: Table<DiagnosticSession, string>;
  lessonProgress!: Table<LessonProgress, string>;
  stepExams!: Table<StepExamProgress, string>;
  transactions!: Table<WalletTransaction, string>;
  inventory!: Table<InventoryItem, string>;
  achievements!: Table<UserAchievement, string>;
  quests!: Table<Quest, string>;
  labyrinthRuns!: Table<LabyrinthRun, string>;
  eventsProgress!: Table<EventProgressRecord, string>;
  customLessons!: Table<Lesson, string>;
  externalSnapshots!: Table<ExternalRatingSnapshot, string>;

  constructor() {
    super('chessquest_db_v1');
    this.version(1).stores({
      profiles: 'id, updatedAt',
      skillRatings: 'id, userId, skillId',
      puzzleAttempts: 'id, userId, puzzleId, mode, ts',
      srsCards: 'id, userId, puzzleId, nextReviewAt',
      games: 'id, userId, kind, status, diagnosticSlot, ts',
      diagnostics: 'id, userId, status, createdAt',
      lessonProgress: 'id, userId, lessonId, stepId, status',
      stepExams: 'id, userId, stepId, passed',
      transactions: 'id, userId, type, ts',
      inventory: 'id, userId, itemId',
      achievements: 'id, userId, achievementId, unlocked',
      quests: 'id, userId, kind, completed',
      labyrinthRuns: 'id, userId, status, updatedAt',
      eventsProgress: 'id, userId, eventId',
      customLessons: 'id, stepId',
      externalSnapshots: 'id, userId, fetchedAt',
    });
  }
}

export const db = new ChessQuestDB();

export function createDefaultProfile(displayName = 'Atallum', id = 'profile-atallum'): Profile {
  const today = new Date().toISOString().slice(0, 10);
  const now = Date.now();
  return {
    id,
    displayName,
    locale: 'ru',
    startRating: 1545,
    chessComNick: 'Atallum',
    lichessNick: 'Atallum',
    activeMentorId: 'ignis',
    equippedAvatarId: 'ignis',
    equippedFrameId: 'frame-obsidian',
    equippedTitle: 'Претендент',
    xp: 0,
    level: 1,
    coins: 120,
    streakDays: 1,
    bestStreakDays: 1,
    streakFreezes: 1,
    lastActiveDate: today,
    labyrinthKeys: 1,
    introCompleted: false,
    settings: {
      theme: 'neon-chess',
      pieceSet: 'tournament',
      boardStyle: 'obsidian',
      moveEffect: 'sparks',
      soundPack: 'lichess-standard',
      soundPackMigratedV2: true,
      soundPackMigratedV3: true,
      soundVolume: 0.75,
      hapticsEnabled: true,
      playerMode: 'embed',
      lichessOffset: 290,
      hideEasyMatesAbove1000: true,
      reducedMotion: false,
      colorblindPalette: false,
      textScale: 1,
      showCoordinates: true,
      enablePremoves: true,
      confirmTouchMoves: false,
    },
    createdAt: now,
    updatedAt: now,
  };
}
