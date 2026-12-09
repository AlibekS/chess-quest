import type { Locale } from '../types/models';

export const TRANSLATIONS: Record<Locale, Record<string, string>> = {
  ru: {
    appName: 'ChessQuest',
    navHub: 'Хаб',
    navDiagnostic: 'Диагностика',
    navPuzzles: 'Задачи',
    navLessons: 'Уроки',
    navPlay: 'Арена',
    navLabyrinth: 'Лабиринт',
    navEvents: 'События',
    navShop: 'Магазин',
    navProfile: 'Профиль',
    navSettings: 'Настройки',
    navMore: 'Ещё',
    knowledgeCoins: 'Знания',
    streakLabel: 'Серия',
    levelLabel: 'Уровень',
    askCurator: 'Вопрос куратору',
    dailyMissionTitle: 'Миссия дня',
    startDiagnostic: 'Начать диагностику',
    continueGame: 'Продолжить партию',
    solvePuzzles: 'К задачам',
    noLimitsBadge: 'Без ограничений',
  },
  en: {
    appName: 'ChessQuest',
    navHub: 'Hub',
    navDiagnostic: 'Diagnostic',
    navPuzzles: 'Puzzles',
    navLessons: 'Lessons',
    navPlay: 'Arena',
    navLabyrinth: 'Labyrinth',
    navEvents: 'Events',
    navShop: 'Shop',
    navProfile: 'Profile',
    navSettings: 'Settings',
    navMore: 'More',
    knowledgeCoins: 'Knowledge',
    streakLabel: 'Streak',
    levelLabel: 'Level',
    askCurator: 'Ask Curator',
    dailyMissionTitle: 'Daily Mission',
    startDiagnostic: 'Start Diagnostic',
    continueGame: 'Resume Game',
    solvePuzzles: 'Solve Puzzles',
    noLimitsBadge: 'Unlimited',
  },
};

export function t(locale: Locale, key: string): string {
  return TRANSLATIONS[locale]?.[key] ?? TRANSLATIONS.ru[key] ?? key;
}
