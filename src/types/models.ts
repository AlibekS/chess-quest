export type Locale = 'ru' | 'en';

export type ThemeId =
  | 'neon-chess'
  | 'classic-wood'
  | 'winter-ice'
  | 'sakura'
  | 'minimal-light'
  | 'retro-pixel';

export type PieceSetId =
  | 'tournament'
  | 'obsidian-neon'
  | 'royal-wood'
  | 'ice-crystal'
  | 'pixel-knights';

export type BoardStyleId =
  | 'obsidian'
  | 'walnut'
  | 'glacier'
  | 'bamboo'
  | 'ivory'
  | 'arcade';

export type MoveEffectId = 'sparks' | 'neon-pulse' | 'frost-shatter' | 'royal-gold';
export type SoundPackId =
  | 'lichess-standard'
  | 'lichess-sfx'
  | 'lichess-piano'
  | 'lichess-nes'
  | 'tactical-wood'
  | 'crystal-synth'
  | 'retro-8bit'
  | 'muted';
export type VideoPlayerMode = 'embed' | 'youtube_tab' | 'html5';

export type SkillAxisId =
  | 'tactics'
  | 'calculation'
  | 'defense'
  | 'conversion'
  | 'opening'
  | 'endgame'
  | 'positional'
  | 'timeManagement'
  | 'stability'
  | 'colorBalance';

export interface UserSettings {
  theme: ThemeId;
  pieceSet: PieceSetId;
  boardStyle: BoardStyleId;
  moveEffect: MoveEffectId;
  soundPack: SoundPackId;
  soundVolume: number;
  hapticsEnabled: boolean;
  playerMode: VideoPlayerMode;
  lichessOffset: number;
  hideEasyMatesAbove1000: boolean;
  reducedMotion: boolean;
  colorblindPalette: boolean;
  textScale: 0.95 | 1 | 1.1;
  showCoordinates: boolean;
  enablePremoves: boolean;
  confirmTouchMoves: boolean;
  geminiApiKey?: string;
  /** Personal Anthropic API key for the AI curator (stored locally only, never synced) */
  anthropicApiKey?: string;
  curatorProvider?: 'auto' | 'claude' | 'gemini' | 'local';
  /** Set once the legacy default synth pack was switched to the Lichess sample pack */
  soundPackMigratedV2?: boolean;
  soundPackMigratedV3?: boolean;
  githubGistToken?: string;
  githubGistId?: string;
  lastSyncAt?: number;
}

export interface Profile {
  id: string;
  displayName: string;
  locale: Locale;
  startRating: number;
  chessComNick: string;
  lichessNick: string;
  activeMentorId: string;
  equippedAvatarId: string;
  equippedFrameId: string;
  equippedTitle: string;
  xp: number;
  level: number;
  coins: number;
  streakDays: number;
  bestStreakDays: number;
  streakFreezes: number;
  lastActiveDate: string; // YYYY-MM-DD
  labyrinthKeys: number;
  introCompleted: boolean;
  settings: UserSettings;
  createdAt: number;
  updatedAt: number;
}

export interface SkillRating {
  id: string; // `${userId}:${skillId}`
  userId: string;
  skillId: string; // 'overall' | SkillAxisId | Lichess theme
  rating: number; // stored in Lichess-equivalent internally for puzzle matching, or Chess.com scale with helper
  rd: number;
  volatility: number;
  attempts: number;
  successes: number;
  updatedAt: number;
}

export interface Puzzle {
  id: string;
  fen: string;
  moves: string[]; // moves[0] is opponent setup move, moves[1], moves[3]... player moves
  rating: number; // Lichess rating
  themes: string[];
  source?: 'lichess' | 'diagnostic' | 'imported' | 'event';
  title?: string;
  hint?: string;
}

export type PuzzleMode =
  | 'auto'
  | 'themes'
  | 'deep_calc'
  | 'storm'
  | 'survival'
  | 'blindfold'
  | 'srs_mistakes'
  | 'daily';

export interface PuzzleAttempt {
  id: string;
  userId: string;
  puzzleId: string;
  mode: PuzzleMode;
  solved: boolean;
  hintsUsed: number;
  timeMs: number;
  ratingBefore: number;
  ratingAfter: number;
  themes: string[];
  ts: number;
}

export interface SpacedRepetitionCard {
  id: string;
  userId: string;
  puzzleId: string;
  fen: string;
  moves: string[];
  themes: string[];
  rating: number;
  origin: 'puzzle_fail' | 'diagnostic' | 'chesscom_import' | 'lichess_import' | 'spar';
  note?: string;
  intervalIndex: number; // 0->1d, 1->3d, 2->7d, 3->21d
  nextReviewAt: number;
  lapses: number;
  createdAt: number;
  updatedAt: number;
}

export type GameKind = 'diagnostic' | 'spar' | 'boss' | 'imported' | 'time_trouble';
export type TimeControlSpec = { label: string; baseSec: number; incSec: number };

export interface CriticalPosition {
  ply: number;
  moveSan: string;
  bestMoveUci: string;
  bestMoveSan?: string;
  fenBefore: string;
  evalBeforeCp: number;
  evalAfterCp: number;
  cpLoss: number;
  severity: 'inaccuracy' | 'mistake' | 'blunder';
  phase: 'opening' | 'middlegame' | 'endgame';
  motifs: string[];
  clockRemainingMs?: number;
}

export interface GameAnalysis {
  acplOverall: number;
  acplByPhase: {
    opening: number;
    middlegame: number;
    endgame: number;
  };
  inaccuracies: number;
  mistakes: number;
  blunders: number;
  deepCalcMissed: number;
  timeTroubleMoves: number;
  timeTroubleAcpl: number;
  conversionOpportunities: number;
  conversionsWon: number;
  openingExitPly: number;
  openingName: string;
  missedMotifs: Record<string, number>;
  evalSeries: number[]; // centipawns from white POV per ply
  criticalPositions: CriticalPosition[];
}

export interface GameRecord {
  id: string;
  userId: string;
  kind: GameKind;
  botId: string;
  botElo: number;
  playerColor: 'w' | 'b';
  timeControl: TimeControlSpec;
  pgn: string;
  fen: string;
  clocksMs: { w: number; b: number };
  lastMoveTs: number;
  status: 'in_progress' | 'completed';
  result?: '1-0' | '0-1' | '1/2-1/2';
  termination?: string;
  diagnosticSlot?: number; // 0..3
  analysis?: GameAnalysis;
  ts: number;
}

export interface AxisScore {
  axis: SkillAxisId;
  labelRu: string;
  labelEn: string;
  score: number; // 0..100
  ratingEq: number; // Chess.com scale
  samplePositions: CriticalPosition[];
  summaryRu: string;
}

export interface DiagnosticSession {
  id: string;
  userId: string;
  status: 'not_started' | 'in_progress' | 'completed';
  currentSlot: number; // 0..3
  botRatingElo: number;
  gameIds: string[];
  axes: AxisScore[];
  topStrengths: AxisScore[];
  topWeaknesses: AxisScore[];
  painPositions: CriticalPosition[];
  recommendedStepOrder: number;
  skippedStepOrders: number[];
  firstMissions: string[];
  externalComparisonSummary?: string;
  createdAt: number;
  completedAt?: number;
}

export interface InteractiveBoardStep {
  fen: string;
  prompt: string;
  expectedUci: string;
  /** Other moves the engine rates as equally good (filled by scripts/verify-content.mjs --write) */
  acceptUci?: string[];
  arrows: [string, string][];
  explanation: string;
  /** Source puzzle on lichess.org (scenes built by scripts/build-lesson-scenes.mjs) */
  lichessId?: string;
  /** The opponent's move that led to `fen` (highlighted as the last move) */
  setupUci?: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  fen?: string;
}

export interface LessonVideo {
  source: 'youtube' | 'html5';
  id: string;
  language: 'ru' | 'en';
  durationMin: number;
  channel: string;
  thumbnail?: string;
  license: string;
  chapters: { timeSec: number; label: string }[];
  directUrl?: string;
}

export interface Lesson {
  id: string;
  stepId: string;
  stepOrder: number;
  order: number;
  title: string;
  summary: string;
  levelRange: [number, number];
  themes: string[];
  practiceTargetCount: number;
  video: LessonVideo;
  interactiveScene: {
    title: string;
    steps: InteractiveBoardStep[];
  };
  quiz: QuizQuestion[];
  isCustom?: boolean;
}

export interface StepDefinition {
  id: string;
  order: number;
  title: string;
  titleEn: string;
  levelRange: [number, number];
  subtitle: string;
  themes: string[];
  lessonIds: string[];
  examThemeFilter: string[];
}

export interface LessonProgress {
  id: string; // `${userId}:${lessonId}`
  userId: string;
  lessonId: string;
  stepId: string;
  status: 'not_started' | 'in_progress' | 'completed';
  watchedConfirmed: boolean;
  interactiveCompleted: boolean;
  quizScore: number; // 0..100
  practiceSolved: number;
  lastVideoSec: number;
  completedAt?: number;
  updatedAt: number;
}

export interface StepExamProgress {
  id: string; // `${userId}:${stepId}`
  userId: string;
  stepId: string;
  passed: boolean;
  skippedByDiagnostic: boolean;
  bestScorePct: number;
  completedAt?: number;
}

export interface WalletTransaction {
  id: string;
  userId: string;
  type: 'earn' | 'spend' | 'refund';
  amount: number;
  rawAmount?: number;
  reason: string;
  sourceRef?: string;
  ts: number;
}

export type ShopCategory =
  | 'theme'
  | 'pieceSet'
  | 'boardStyle'
  | 'moveEffect'
  | 'soundPack'
  | 'mentor'
  | 'avatar'
  | 'frame'
  | 'title'
  | 'consumable';

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface ShopItem {
  id: string;
  category: ShopCategory;
  targetValue: string;
  name: string;
  description: string;
  rarity: Rarity;
  price: number;
  source: 'shop' | 'achievement' | 'event' | 'starter';
  unlockCondition?: string;
  previewBadge?: string;
}

export interface InventoryItem {
  id: string; // `${userId}:${itemId}`
  userId: string;
  itemId: string;
  acquiredAt: number;
  source: string;
  spentCoins: number;
  refunded?: boolean;
}

export interface CharacterMentor {
  id: string;
  name: string;
  epithet: string;
  specialty: string;
  portrait: string;
  accentColor: string;
  unlockRequirement?: string;
  starter: boolean;
  styleTag: 'aggressive' | 'positional' | 'blitz' | 'endgame' | 'tricky';
  lines: {
    greeting: string[];
    puzzleSolved: string[];
    puzzleFailed: string[];
    blunder: string[];
    brilliant: string[];
    timeTrouble: string[];
    victory: string[];
    defeat: string[];
  };
}

export interface Achievement {
  id: string;
  title: string;
  description: string;
  category: 'puzzles' | 'diagnostic' | 'lessons' | 'arena' | 'labyrinth' | 'events' | 'secret';
  rarity: Rarity;
  target: number;
  rewardCoins: number;
  rewardItemId?: string;
  hidden?: boolean;
}

export interface UserAchievement {
  id: string; // `${userId}:${achievementId}`
  userId: string;
  achievementId: string;
  progress: number;
  unlocked: boolean;
  unlockedAt?: number;
}

export interface Quest {
  id: string;
  userId: string;
  kind: 'daily' | 'weekly' | 'story' | 'weakness';
  title: string;
  description: string;
  metric: 'puzzles_solved' | 'lessons_done' | 'games_played' | 'labyrinth_rooms' | 'theme_puzzles' | 'boss_stage';
  themeFilter?: string;
  target: number;
  progress: number;
  rewardCoins: number;
  rewardXp: number;
  completed: boolean;
  expiresAt?: number;
  actNumber?: number;
}

export type RoomType =
  | 'start'
  | 'puzzle'
  | 'spar'
  | 'endgame'
  | 'find_blunder'
  | 'blindfold'
  | 'trap_timed'
  | 'treasure'
  | 'merchant'
  | 'campfire'
  | 'minigame_knight'
  | 'minigame_coords'
  | 'minigame_pawns'
  | 'boss';

export interface LabyrinthRelic {
  id: string;
  name: string;
  description: string;
  effectType: 'shield_error' | 'extra_time' | 'xray_hint' | 'double_coins' | 'heal_campfire';
}

export interface LabyrinthNode {
  id: string;
  floor: number;
  row: number;
  col: number;
  type: RoomType;
  title: string;
  description: string;
  requiresKey?: boolean;
  nextIds: string[];
  revealed: boolean;
  cleared: boolean;
  rewardCoins: number;
}

export interface LabyrinthRun {
  id: string;
  userId: string;
  seed: number;
  floor: number;
  hp: number;
  maxHp: number;
  currentNodeId: string;
  nodes: LabyrinthNode[];
  relics: LabyrinthRelic[];
  goldRun: number;
  status: 'active' | 'victory' | 'defeat';
  startedAt: number;
  updatedAt: number;
}

export interface EventProgressRecord {
  id: string; // `${userId}:${eventId}`
  userId: string;
  eventId: string;
  prologueSolvedIds: string[];
  adventClaimedDays: number[];
  stormBestScore: number;
  bossStageCleared: number; // 0..3
  unlockAllPhasesPreview: boolean;
  rewardsClaimed: boolean;
  updatedAt: number;
}

export interface ExternalRatingSnapshot {
  id: string;
  userId: string;
  fetchedAt: number;
  chessCom: {
    username: string;
    rapid: number;
    rapidBest: number;
    blitz: number;
    blitzBest: number;
    bullet: number;
    tacticsBest: number;
    puzzleRushBest: number;
  };
  lichess: {
    username: string;
    rapid: number;
    blitz: number;
    bullet: number;
    puzzle: number;
    totalGames: number;
  };
  recentOpeningStats: {
    eco: string;
    name: string;
    games: number;
    winRate: number;
    color: 'w' | 'b';
  }[];
  source: 'live' | 'cached_fallback';
}

export interface ProfileSnapshot {
  schemaVersion: number;
  exportedAt: number;
  profile: Profile;
  skillRatings: SkillRating[];
  puzzleAttempts: PuzzleAttempt[];
  srsCards: SpacedRepetitionCard[];
  games: GameRecord[];
  diagnostics: DiagnosticSession[];
  lessonProgress: LessonProgress[];
  stepExams: StepExamProgress[];
  transactions: WalletTransaction[];
  inventory: InventoryItem[];
  achievements: UserAchievement[];
  quests: Quest[];
  labyrinthRuns: LabyrinthRun[];
  eventsProgress: EventProgressRecord[];
  customLessons: Lesson[];
}
