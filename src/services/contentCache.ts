import type { Lesson, StepDefinition } from '../types/models';
import type { EcoEntry } from '../modules/diagnostic/MotifDetector';
import { puzzleRepo } from '../modules/puzzles/PuzzleRepository';

export interface LessonsCatalogData {
  steps: StepDefinition[];
  lessons: Lesson[];
}

class ContentCache {
  private lessonsData: LessonsCatalogData | null = null;
  private lessonsPromise: Promise<LessonsCatalogData> | null = null;

  private winterEventData: unknown = null;
  private winterPromise: Promise<unknown> | null = null;

  private ecoData: EcoEntry[] | null = null;
  private ecoPromise: Promise<EcoEntry[]> | null = null;

  private get base() {
    return import.meta.env.BASE_URL || '/';
  }

  public getLessonsSync(): LessonsCatalogData | null {
    return this.lessonsData;
  }

  public async getLessonsCatalog(): Promise<LessonsCatalogData> {
    if (this.lessonsData) return this.lessonsData;
    if (!this.lessonsPromise) {
      this.lessonsPromise = fetch(`${this.base}data/lessons-catalog.json`)
        .then((r) => {
          if (!r.ok) throw new Error('Failed to load lessons');
          return r.json();
        })
        .then((d: LessonsCatalogData) => {
          this.lessonsData = d;
          return d;
        })
        .catch((err) => {
          this.lessonsPromise = null;
          throw err;
        });
    }
    return this.lessonsPromise;
  }

  public getWinterEventSync<T>(): T | null {
    return this.winterEventData as T | null;
  }

  public async getWinterEvent<T>(): Promise<T> {
    if (this.winterEventData) return this.winterEventData as T;
    if (!this.winterPromise) {
      this.winterPromise = fetch(`${this.base}data/events/winter-2026.json`)
        .then((r) => {
          if (!r.ok) throw new Error('Failed to load winter event');
          return r.json();
        })
        .then((d) => {
          this.winterEventData = d;
          return d;
        })
        .catch((err) => {
          this.winterPromise = null;
          throw err;
        });
    }
    return this.winterPromise as Promise<T>;
  }

  public async getEcoOpenings(): Promise<EcoEntry[]> {
    if (this.ecoData) return this.ecoData;
    if (!this.ecoPromise) {
      this.ecoPromise = fetch(`${this.base}data/eco-openings.json`)
        .then((r) => (r.ok ? r.json() : []))
        .then((d: EcoEntry[]) => {
          this.ecoData = d;
          return d;
        })
        .catch(() => {
          this.ecoPromise = null;
          return [];
        });
    }
    return this.ecoPromise;
  }

  public prewarmAll() {
    puzzleRepo.init().catch(() => {});
    this.getLessonsCatalog().catch(() => {});
    this.getWinterEvent().catch(() => {});
    this.getEcoOpenings().catch(() => {});
  }
}

export const contentCache = new ContentCache();
