import type { Puzzle } from '../../types/models';

export type RawPuzzleTuple = [string, string, string, number, number[]];

export interface PuzzleManifest {
  version: number;
  totalPuzzles: number;
  themes: string[];
  themeLabelsRu: Record<string, string>;
  buckets: { id: string; min: number; max: number; count: number }[];
  themeCounts: Record<string, number>;
  themeCounts1000to2400: Record<string, number>;
  shards: { file: string; bucket: string; minRating: number; maxRating: number; count: number }[];
}

export const THEME_GROUPS: { id: string; title: string; themes: string[] }[] = [
  {
    id: 'tactics',
    title: 'Тактика',
    themes: [
      'fork',
      'pin',
      'skewer',
      'discoveredAttack',
      'deflection',
      'attraction',
      'interference',
      'xRayAttack',
      'intermezzo',
      'clearance',
      'trappedPiece',
      'hangingPiece',
      'sacrifice',
      'quietMove',
      'zugzwang',
      'capturingDefender',
      'overloading',
    ],
  },
  {
    id: 'mate',
    title: 'Мат',
    themes: ['mateIn1', 'mateIn2', 'mateIn3', 'mateIn4', 'backRankMate', 'smotheredMate', 'exposedKing', 'doubleCheck'],
  },
  {
    id: 'endgame',
    title: 'Эндшпиль',
    themes: ['rookEndgame', 'pawnEndgame', 'queenEndgame', 'bishopEndgame', 'knightEndgame', 'advancedPawn', 'promotion'],
  },
  {
    id: 'defense',
    title: 'Защита и фазы',
    themes: ['defensiveMove', 'opening', 'middlegame', 'endgame', 'long', 'veryLong', 'master'],
  },
];

class PuzzleRepository {
  private manifest: PuzzleManifest | null = null;
  private corePuzzles: Puzzle[] = [];
  private loadedShards = new Map<string, Puzzle[]>();
  private loadingPromise: Promise<void> | null = null;

  private get baseUrl() {
    return import.meta.env.BASE_URL || '/';
  }

  public async init(): Promise<PuzzleManifest> {
    if (this.manifest) return this.manifest;
    if (!this.loadingPromise) {
      this.loadingPromise = (async () => {
        const [manRes, coreRes] = await Promise.all([
          fetch(`${this.baseUrl}data/puzzles/manifest.json`),
          fetch(`${this.baseUrl}data/puzzles/core-pack.json`),
        ]);
        const man = (await manRes.json()) as PuzzleManifest;
        const core = (await coreRes.json()) as { themes: string[]; puzzles: RawPuzzleTuple[] };
        this.manifest = man;
        this.corePuzzles = core.puzzles.map((t) => this.decodeTuple(t, man.themes));
      })();
    }
    await this.loadingPromise;
    return this.manifest!;
  }

  private decodeTuple(tuple: RawPuzzleTuple, themes: string[]): Puzzle {
    return {
      id: tuple[0],
      fen: tuple[1],
      moves: tuple[2].split(' '),
      rating: tuple[3],
      themes: tuple[4].map((idx) => themes[idx]).filter(Boolean),
      source: 'lichess',
    };
  }

  public getManifestSync(): PuzzleManifest | null {
    return this.manifest;
  }

  public getThemeLabelRu(theme: string): string {
    return this.manifest?.themeLabelsRu?.[theme] ?? theme;
  }

  private async ensureShardsForRange(minRating: number, maxRating: number, limitShards = 2): Promise<Puzzle[]> {
    const man = await this.init();
    const matching = man.shards.filter((s) => s.maxRating >= minRating && s.minRating <= maxRating);
    const toLoad = matching.filter((s) => !this.loadedShards.has(s.file)).slice(0, limitShards);

    await Promise.all(
      toLoad.map(async (shardMeta) => {
        try {
          const res = await fetch(`${this.baseUrl}data/puzzles/${shardMeta.file}`);
          if (!res.ok) return;
          const tuples = (await res.json()) as RawPuzzleTuple[];
          this.loadedShards.set(
            shardMeta.file,
            tuples.map((t) => this.decodeTuple(t, man.themes))
          );
        } catch {
          // Offline fallback relies on corePuzzles & already cached shards
        }
      })
    );

    const pool: Puzzle[] = [];
    for (const shardMeta of matching) {
      const cached = this.loadedShards.get(shardMeta.file);
      if (cached) pool.push(...cached);
    }
    return pool.length > 0 ? pool : this.corePuzzles;
  }

  public async getNextPuzzle(opts: {
    targetLichessRating: number;
    tolerance?: number;
    themes?: string[];
    excludeIds?: Set<string>;
    hideEasyMates?: boolean;
    minDepthHalfMoves?: number; // e.g., 6 means 3 full player moves (6 total moves in array)
    playerColor?: 'w' | 'b' | 'any';
  }): Promise<Puzzle> {
    await this.init();
    const tol = opts.tolerance ?? 120;
    const minR = Math.max(900, opts.targetLichessRating - tol);
    const maxR = Math.min(2600, opts.targetLichessRating + tol);

    const filterPool = (source: Puzzle[], rMin: number, rMax: number, relaxThemes = false) =>
      source.filter((p) => {
        if (opts.excludeIds?.has(p.id)) return false;
        if (p.rating < rMin || p.rating > rMax) return false;
        if (opts.hideEasyMates && (p.themes.includes('mateIn1') || p.themes.includes('mateIn2') || p.themes.includes('oneMove'))) {
          return false;
        }
        if (opts.minDepthHalfMoves && p.moves.length < opts.minDepthHalfMoves) {
          return false;
        }
        if (opts.playerColor && opts.playerColor !== 'any') {
          const fenTurn = p.fen.split(' ')[1] === 'w' ? 'w' : 'b';
          const playerSide = fenTurn === 'w' ? 'b' : 'w';
          if (playerSide !== opts.playerColor) return false;
        }
        if (!relaxThemes && opts.themes && opts.themes.length > 0) {
          if (!p.themes.some((t) => opts.themes!.includes(t))) return false;
        }
        return true;
      });

    // If matching shards are not yet loaded, warm them in background and immediately serve from corePuzzles!
    const man = this.manifest!;
    const matching = man.shards.filter((s) => s.maxRating >= minR && s.minRating <= maxR);
    const hasLoadedShardForRange = matching.some((s) => this.loadedShards.has(s.file));

    let pool: Puzzle[] = [];
    if (hasLoadedShardForRange) {
      for (const s of matching) {
        const cached = this.loadedShards.get(s.file);
        if (cached) pool.push(...cached);
      }
    } else {
      // Non-blocking background fetch of shards + instant return from corePuzzles!
      this.ensureShardsForRange(minR, maxR, 2).catch(() => {});
      pool = this.corePuzzles;
    }

    let candidates = filterPool(pool, minR, maxR);
    if (candidates.length < 5 && hasLoadedShardForRange) {
      pool = await this.ensureShardsForRange(minR - 200, maxR + 200, 3);
      candidates = filterPool(pool, minR - 220, maxR + 220);
    }
    if (candidates.length === 0) {
      candidates = filterPool(this.corePuzzles, minR - 400, maxR + 400);
    }
    if (candidates.length === 0) {
      candidates = filterPool(this.corePuzzles, 900, 2600, true);
    }
    if (candidates.length === 0) {
      candidates = this.corePuzzles;
    }

    // Prefer closest to target rating among a random sample of 40 candidates
    const sampleSize = Math.min(candidates.length, 45);
    let best = candidates[Math.floor(Math.random() * candidates.length)];
    let bestDist = Math.abs(best.rating - opts.targetLichessRating);
    for (let i = 0; i < sampleSize; i++) {
      const c = candidates[Math.floor(Math.random() * candidates.length)];
      const dist = Math.abs(c.rating - opts.targetLichessRating);
      if (dist < bestDist) {
        best = c;
        bestDist = dist;
      }
    }
    return best;
  }

  public async getDailyPuzzle(): Promise<Puzzle> {
    await this.init();
    const dayKey = new Date().toISOString().slice(0, 10);
    let hash = 0;
    for (let i = 0; i < dayKey.length; i++) {
      hash = (hash * 31 + dayKey.charCodeAt(i)) >>> 0;
    }
    const candidates = this.corePuzzles.filter((p) => p.rating >= 1650 && p.rating <= 2150);
    const source = candidates.length > 0 ? candidates : this.corePuzzles;
    return source[hash % source.length];
  }

  public async prefetchAllShards(onProgress?: (loaded: number, total: number) => void): Promise<number> {
    const man = await this.init();
    let done = 0;
    const total = man.shards.length;
    for (const s of man.shards) {
      if (!this.loadedShards.has(s.file)) {
        try {
          const res = await fetch(`${this.baseUrl}data/puzzles/${s.file}`);
          if (res.ok) {
            const tuples = (await res.json()) as RawPuzzleTuple[];
            this.loadedShards.set(
              s.file,
              tuples.map((t) => this.decodeTuple(t, man.themes))
            );
          }
        } catch {
          // skip
        }
      }
      done++;
      onProgress?.(done, total);
    }
    return done;
  }
}

export const puzzleRepo = new PuzzleRepository();
