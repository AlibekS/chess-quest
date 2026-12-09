import { Chess } from 'chess.js';

export interface EngineLine {
  multipv: number;
  depth: number;
  scoreCp: number; // from side-to-move POV
  mateIn?: number; // from side-to-move POV
  pv: string[];
}

export interface EvalResult {
  bestMove: string;
  lines: EngineLine[];
  scoreCpWhite: number; // normalized to White POV
  mateInWhite?: number;
}

export type BotStyle = 'balanced' | 'aggressive' | 'positional' | 'tricky' | 'endgame' | 'fortress';

function parseScoreFromInfo(line: string): { scoreCp?: number; mateIn?: number } {
  const mateMatch = line.match(/\bscore mate (-?\d+)/);
  if (mateMatch) {
    const m = parseInt(mateMatch[1], 10);
    return { mateIn: m, scoreCp: m > 0 ? 10000 - m * 50 : -10000 - m * 50 };
  }
  const cpMatch = line.match(/\bscore cp (-?\d+)/);
  if (cpMatch) {
    return { scoreCp: parseInt(cpMatch[1], 10) };
  }
  return {};
}

interface SearchOutcome {
  bestMove: string;
  lines: EngineLine[];
}

/**
 * Apply a UCI move to a chess.js instance without throwing.
 * chess.js v1 throws on illegal moves; a stale/garbled engine answer must never
 * crash a game loop (that left games stuck on the bot's turn).
 */
export function tryApplyUci(chess: Chess, uci: string | undefined | null) {
  if (!uci || uci.length < 4) return null;
  try {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
  } catch {
    return null;
  }
}

class StockfishClient {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners: Set<(line: string) => void> = new Set();
  private useFallbackAsm = false;
  /** Number of `go` commands sent to the current worker. */
  private searchesStarted = 0;
  /** Number of `bestmove` lines received from the current worker. */
  private bestmovesSeen = 0;
  private idleWaiters: Array<() => void> = [];

  private resetWorker() {
    try {
      this.worker?.terminate();
    } catch {
      // ignore
    }
    this.worker = null;
    this.readyPromise = null;
    this.searchesStarted = 0;
    this.bestmovesSeen = 0;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    waiters.forEach((fn) => fn());
  }

  private ensureInit(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    if (typeof Worker === 'undefined') {
      return Promise.reject(new Error('Web Workers unavailable'));
    }

    const base = import.meta.env.BASE_URL || '/';
    const scriptUrl = this.useFallbackAsm
      ? `${base}stockfish/stockfish-19-asm.js`
      : `${base}stockfish/stockfish-19-lite-single.js`;

    const promise = new Promise<void>((resolve, reject) => {
      try {
        const w = new Worker(scriptUrl);
        this.worker = w;
        this.searchesStarted = 0;
        this.bestmovesSeen = 0;

        const fallback = () => {
          w.terminate();
          this.worker = null;
          this.readyPromise = null;
          this.useFallbackAsm = true;
          this.ensureInit().then(resolve).catch(reject);
        };

        const timeout = setTimeout(() => {
          if (!this.useFallbackAsm) fallback();
          else {
            this.readyPromise = null;
            reject(new Error('Stockfish init timeout'));
          }
        }, 12000);

        w.onerror = () => {
          clearTimeout(timeout);
          if (!this.useFallbackAsm && this.worker === w) fallback();
          else if (this.worker === w) {
            this.resetWorker();
            reject(new Error('Stockfish worker failed'));
          }
        };

        let uciOk = false;
        let ready = false;
        w.onmessage = (ev: MessageEvent) => {
          if (this.worker !== w) return;
          const text = String(ev.data ?? '');
          if (text.startsWith('bestmove')) {
            this.bestmovesSeen++;
          }
          for (const fn of this.listeners) fn(text);
          if (this.bestmovesSeen >= this.searchesStarted && this.idleWaiters.length) {
            const waiters = this.idleWaiters;
            this.idleWaiters = [];
            waiters.forEach((fn) => fn());
          }
          if (!ready) {
            if (text.includes('uciok') && !uciOk) {
              uciOk = true;
              w.postMessage('isready');
            } else if (text.includes('readyok')) {
              ready = true;
              clearTimeout(timeout);
              resolve();
            }
          }
        };
        w.postMessage('uci');
      } catch (err) {
        this.readyPromise = null;
        reject(err);
      }
    });
    this.readyPromise = promise;
    return promise;
  }

  /**
   * Make sure no search from an earlier request is still running, otherwise its
   * late `bestmove` would be taken as the answer for the next position.
   */
  private async waitUntilIdle(timeoutMs = 2500): Promise<void> {
    if (!this.worker || this.bestmovesSeen >= this.searchesStarted) return;
    this.worker.postMessage('stop');
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, timeoutMs);
      this.idleWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
    if (this.worker && this.bestmovesSeen < this.searchesStarted) {
      // Engine is wedged: start a fresh worker.
      this.resetWorker();
      await this.ensureInit();
    }
  }

  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => {});
    return next;
  }

  /** One isolated engine search. Must be called inside runExclusive. */
  private async search(fen: string, setup: string[], goCmd: string, hardTimeoutMs: number): Promise<SearchOutcome> {
    await this.waitUntilIdle();
    await this.ensureInit();
    const w = this.worker;
    if (!w) return { bestMove: '', lines: [] };

    const linesMap = new Map<number, EngineLine>();
    const myIndex = this.searchesStarted + 1;

    return new Promise<SearchOutcome>((resolve) => {
      let settled = false;
      let graceTimer: ReturnType<typeof setTimeout> | undefined;

      const finish = (bestMove: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        if (graceTimer) clearTimeout(graceTimer);
        this.listeners.delete(onLine);
        const lines = Array.from(linesMap.values()).sort((a, b) => a.multipv - b.multipv);
        resolve({ bestMove: bestMove && bestMove !== '(none)' && bestMove !== '0000' ? bestMove : '', lines });
      };

      const hardTimer = setTimeout(() => {
        // Ask the engine to stop and give it a moment to report its best move.
        if (this.worker === w) w.postMessage('stop');
        graceTimer = setTimeout(() => finish(''), 1200);
      }, hardTimeoutMs);

      const onLine = (msg: string) => {
        if (msg.startsWith('bestmove')) {
          // bestmovesSeen is already incremented for this line
          if (this.bestmovesSeen === myIndex) finish(msg.split(/\s+/)[1] || '');
          return;
        }
        // Only accept analysis lines produced by our own search
        if (this.bestmovesSeen !== myIndex - 1) return;
        if (msg.startsWith('info ') && msg.includes(' pv ')) {
          const mpvMatch = msg.match(/\bmultipv (\d+)/);
          const depthMatch = msg.match(/\bdepth (\d+)/);
          const pvMatch = msg.match(/\bpv (.+)$/);
          const mpv = mpvMatch ? parseInt(mpvMatch[1], 10) : 1;
          const d = depthMatch ? parseInt(depthMatch[1], 10) : 1;
          const pv = pvMatch ? pvMatch[1].trim().split(/\s+/) : [];
          const { scoreCp, mateIn } = parseScoreFromInfo(msg);
          if (scoreCp !== undefined) {
            linesMap.set(mpv, { multipv: mpv, depth: d, scoreCp, mateIn, pv });
          }
        }
      };

      this.listeners.add(onLine);
      for (const cmd of setup) w.postMessage(cmd);
      w.postMessage(`position fen ${fen}`);
      this.searchesStarted = myIndex;
      w.postMessage(goCmd);
    });
  }

  public async evaluatePosition(
    fen: string,
    opts: { depth?: number; movetimeMs?: number; multiPv?: number } = {}
  ): Promise<EvalResult> {
    const depth = opts.depth ?? 14;
    const multiPv = opts.multiPv ?? 2;

    try {
      await this.ensureInit();
    } catch {
      return this.fallbackHeuristicEval(fen);
    }

    return this.runExclusive(async () => {
      const turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      let outcome: SearchOutcome;
      try {
        outcome = await this.search(
          fen,
          ['setoption name UCI_LimitStrength value false', `setoption name MultiPV value ${multiPv}`],
          opts.movetimeMs ? `go movetime ${opts.movetimeMs}` : `go depth ${depth}`,
          (opts.movetimeMs ?? 2500) + 4500
        );
      } catch {
        return this.fallbackHeuristicEval(fen);
      }
      const { lines, bestMove } = outcome;
      const top = lines[0];
      const rawCp = top?.scoreCp ?? 0;
      const scoreCpWhite = turn === 'w' ? rawCp : -rawCp;
      const mateInWhite = top?.mateIn !== undefined ? (turn === 'w' ? top.mateIn : -top.mateIn) : undefined;
      return {
        bestMove: bestMove || top?.pv?.[0] || '',
        lines,
        scoreCpWhite,
        mateInWhite,
      };
    });
  }

  public async getBotMove(
    fen: string,
    opts: { elo: number; style?: BotStyle; movetimeMs?: number }
  ): Promise<{ uci: string; evalWhiteCp: number }> {
    let chess: Chess;
    try {
      chess = new Chess(fen);
    } catch {
      return { uci: '', evalWhiteCp: 0 };
    }
    const legalMoves = chess.moves({ verbose: true });
    if (legalMoves.length === 0) return { uci: '', evalWhiteCp: 0 };
    const legalUci = new Set(legalMoves.map((m) => `${m.from}${m.to}${m.promotion || ''}`));
    const randomLegal = () => {
      const m = legalMoves[Math.floor(Math.random() * legalMoves.length)];
      return `${m.from}${m.to}${m.promotion || ''}`;
    };
    if (legalMoves.length === 1) {
      return { uci: randomLegal(), evalWhiteCp: 0 };
    }

    const clampedElo = Math.max(1100, Math.min(2300, Math.round(opts.elo)));
    const style = opts.style ?? 'balanced';

    try {
      await this.ensureInit();
    } catch {
      return { uci: randomLegal(), evalWhiteCp: 0 };
    }

    return this.runExclusive(async () => {
      const turn = chess.turn();
      const movetime = opts.movetimeMs ?? (clampedElo < 1500 ? 450 : clampedElo < 1900 ? 700 : 950);
      // Map Chess.com Elo roughly to Stockfish UCI_Elo (minimum supported in SF19 is 1320)
      const sfElo = Math.max(1320, Math.min(2850, clampedElo));

      let outcome: SearchOutcome = { bestMove: '', lines: [] };
      try {
        outcome = await this.search(
          fen,
          [
            'setoption name MultiPV value 3',
            'setoption name UCI_LimitStrength value true',
            `setoption name UCI_Elo value ${sfElo}`,
          ],
          `go movetime ${movetime}`,
          movetime + 3500
        );
      } catch {
        // fall through to the legal-move fallback below
      }

      // Never trust engine output blindly: only keep moves legal in *this* position
      const lines = outcome.lines.filter((l) => l.pv[0] && legalUci.has(l.pv[0]));
      const topEvalWhite = lines[0] ? (turn === 'w' ? lines[0].scoreCp : -lines[0].scoreCp) : 0;

      let chosenUci = legalUci.has(outcome.bestMove) ? outcome.bestMove : lines[0]?.pv?.[0] || '';
      // Add controlled "humanity" & persona style from top 3 MultiPV if scores are close
      if (lines.length >= 2 && Math.abs((lines[0].scoreCp ?? 0) - (lines[1].scoreCp ?? 0)) <= 75) {
        const resultOf = (u: string) => {
          const copy = new Chess(fen);
          const mv = tryApplyUci(copy, u);
          return mv ? { mv, check: copy.inCheck() } : null;
        };
        if (style === 'aggressive') {
          const attacking = lines.find((l) => {
            const r = resultOf(l.pv[0]);
            return r && (r.mv.captured || r.check);
          });
          if (attacking?.pv[0]) chosenUci = attacking.pv[0];
        } else if (style === 'tricky' && Math.random() < 0.38 && lines[1].pv[0]) {
          chosenUci = lines[1].pv[0];
        } else if (style === 'endgame') {
          const trade = lines.find((l) => resultOf(l.pv[0])?.mv.captured);
          if (trade?.pv[0]) chosenUci = trade.pv[0];
        } else if (clampedElo < 1750 && Math.random() < 0.22 && lines[1].pv[0]) {
          chosenUci = lines[1].pv[0];
        }
      }

      if (!legalUci.has(chosenUci)) {
        chosenUci = randomLegal();
      }
      return { uci: chosenUci, evalWhiteCp: topEvalWhite };
    });
  }

  public async verifyAlternativePuzzleMove(
    fenAfterMove: string,
    expectedScoreAdvantageCp = 300
  ): Promise<boolean> {
    const chess = new Chess(fenAfterMove);
    if (chess.isCheckmate()) return true;
    const res = await this.evaluatePosition(fenAfterMove, { depth: 12, movetimeMs: 650, multiPv: 1 });
    // After the player's move, it is the opponent's turn!
    // So if opponent's evaluation from their POV is <= -expectedScoreAdvantageCp or mateIn < 0, player won!
    const top = res.lines[0];
    if (!top) return false;
    if (top.mateIn !== undefined && top.mateIn < 0) return true;
    return top.scoreCp <= -expectedScoreAdvantageCp;
  }

  private fallbackHeuristicEval(fen: string): EvalResult {
    const chess = new Chess(fen);
    const values: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
    let whiteScore = 0;
    for (const row of chess.board()) {
      for (const sq of row) {
        if (!sq) continue;
        const val = values[sq.type] ?? 0;
        whiteScore += sq.color === 'w' ? val : -val;
      }
    }
    const turn = chess.turn();
    const moves = chess.moves({ verbose: true });
    const first = moves[0] ? `${moves[0].from}${moves[0].to}${moves[0].promotion || ''}` : '';
    return {
      bestMove: first,
      lines: [
        {
          multipv: 1,
          depth: 1,
          scoreCp: turn === 'w' ? whiteScore : -whiteScore,
          pv: first ? [first] : [],
        },
      ],
      scoreCpWhite: whiteScore,
    };
  }
}

export const stockfishClient = new StockfishClient();
