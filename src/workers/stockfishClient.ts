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

class StockfishClient {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners: Set<(line: string) => void> = new Set();
  private useFallbackAsm = false;

  private ensureInit(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    if (typeof Worker === 'undefined') {
      return Promise.reject(new Error('Web Workers unavailable'));
    }

    const base = import.meta.env.BASE_URL || '/';
    const scriptUrl = this.useFallbackAsm
      ? `${base}stockfish/stockfish-19-asm.js`
      : `${base}stockfish/stockfish-19-lite-single.js`;

    this.readyPromise = new Promise((resolve, reject) => {
      try {
        const w = new Worker(scriptUrl);
        this.worker = w;
        const timeout = setTimeout(() => {
          if (!this.useFallbackAsm) {
            w.terminate();
            this.worker = null;
            this.readyPromise = null;
            this.useFallbackAsm = true;
            this.ensureInit().then(resolve).catch(reject);
          } else {
            reject(new Error('Stockfish init timeout'));
          }
        }, 12000);

        w.onerror = () => {
          clearTimeout(timeout);
          if (!this.useFallbackAsm) {
            w.terminate();
            this.worker = null;
            this.readyPromise = null;
            this.useFallbackAsm = true;
            this.ensureInit().then(resolve).catch(reject);
          } else {
            reject(new Error('Stockfish worker failed'));
          }
        };

        let uciOk = false;
        const onMsg = (ev: MessageEvent) => {
          const text = String(ev.data ?? '');
          for (const fn of this.listeners) fn(text);
          if (text.includes('uciok') && !uciOk) {
            uciOk = true;
            w.postMessage('isready');
          } else if (text.includes('readyok')) {
            clearTimeout(timeout);
            resolve();
          }
        };
        w.onmessage = onMsg;
        w.postMessage('uci');
      } catch (err) {
        reject(err);
      }
    });

    return this.readyPromise;
  }

  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => {});
    return next;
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
      const w = this.worker!;
      const turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const linesMap = new Map<number, EngineLine>();

      return new Promise<EvalResult>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          finish('0000');
        }, (opts.movetimeMs ?? 2500) + 4500);

        const finish = (bestMove: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.listeners.delete(onLine);
          const lines = Array.from(linesMap.values()).sort((a, b) => a.multipv - b.multipv);
          const top = lines[0];
          const rawCp = top?.scoreCp ?? 0;
          const scoreCpWhite = turn === 'w' ? rawCp : -rawCp;
          const mateInWhite =
            top?.mateIn !== undefined ? (turn === 'w' ? top.mateIn : -top.mateIn) : undefined;
          resolve({
            bestMove: bestMove !== '0000' ? bestMove : top?.pv?.[0] ?? '',
            lines,
            scoreCpWhite,
            mateInWhite,
          });
        };

        const onLine = (msg: string) => {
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
          } else if (msg.startsWith('bestmove ')) {
            const bm = msg.split(/\s+/)[1] || '';
            finish(bm);
          }
        };

        this.listeners.add(onLine);
        w.postMessage(`setoption name UCI_LimitStrength value false`);
        w.postMessage(`setoption name MultiPV value ${multiPv}`);
        w.postMessage(`position fen ${fen}`);
        if (opts.movetimeMs) {
          w.postMessage(`go movetime ${opts.movetimeMs}`);
        } else {
          w.postMessage(`go depth ${depth}`);
        }
      });
    });
  }

  public async getBotMove(
    fen: string,
    opts: { elo: number; style?: BotStyle; movetimeMs?: number }
  ): Promise<{ uci: string; evalWhiteCp: number }> {
    const chess = new Chess(fen);
    const legalMoves = chess.moves({ verbose: true });
    if (legalMoves.length === 0) return { uci: '', evalWhiteCp: 0 };
    if (legalMoves.length === 1) {
      const m = legalMoves[0];
      return { uci: `${m.from}${m.to}${m.promotion || ''}`, evalWhiteCp: 0 };
    }

    const clampedElo = Math.max(1100, Math.min(2300, Math.round(opts.elo)));
    const style = opts.style ?? 'balanced';

    try {
      await this.ensureInit();
    } catch {
      const m = legalMoves[Math.floor(Math.random() * legalMoves.length)];
      return { uci: `${m.from}${m.to}${m.promotion || ''}`, evalWhiteCp: 0 };
    }

    return this.runExclusive(async () => {
      const w = this.worker!;
      const turn = chess.turn();
      const linesMap = new Map<number, EngineLine>();
      const movetime = opts.movetimeMs ?? (clampedElo < 1500 ? 450 : clampedElo < 1900 ? 700 : 950);

      return new Promise<{ uci: string; evalWhiteCp: number }>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          finish('');
        }, movetime + 3500);

        const finish = (engineBest: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.listeners.delete(onLine);

          const lines = Array.from(linesMap.values()).sort((a, b) => a.multipv - b.multipv);
          const topEvalWhite = lines[0] ? (turn === 'w' ? lines[0].scoreCp : -lines[0].scoreCp) : 0;

          let chosenUci = engineBest || lines[0]?.pv?.[0] || '';
          // Add controlled "humanity" & persona style from top 3 MultiPV if scores are close
          if (lines.length >= 2 && Math.abs((lines[0].scoreCp ?? 0) - (lines[1].scoreCp ?? 0)) <= 75) {
            if (style === 'aggressive') {
              const attacking = lines.find((l) => {
                const u = l.pv[0];
                if (!u) return false;
                const copy = new Chess(fen);
                const mv = copy.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
                return mv && (mv.captured || copy.inCheck());
              });
              if (attacking?.pv[0]) chosenUci = attacking.pv[0];
            } else if (style === 'tricky' && Math.random() < 0.38 && lines[1].pv[0]) {
              chosenUci = lines[1].pv[0];
            } else if (style === 'endgame') {
              const trade = lines.find((l) => {
                const u = l.pv[0];
                if (!u) return false;
                const copy = new Chess(fen);
                const mv = copy.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
                return mv && mv.captured;
              });
              if (trade?.pv[0]) chosenUci = trade.pv[0];
            } else if (clampedElo < 1750 && Math.random() < 0.22 && lines[1].pv[0]) {
              chosenUci = lines[1].pv[0];
            }
          }

          if (!chosenUci) {
            const m = legalMoves[0];
            chosenUci = `${m.from}${m.to}${m.promotion || ''}`;
          }
          resolve({ uci: chosenUci, evalWhiteCp: topEvalWhite });
        };

        const onLine = (msg: string) => {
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
          } else if (msg.startsWith('bestmove ')) {
            const bm = msg.split(/\s+/)[1] || '';
            finish(bm);
          }
        };

        this.listeners.add(onLine);
        w.postMessage('setoption name MultiPV value 3');
        w.postMessage('setoption name UCI_LimitStrength value true');
        // Map Chess.com Elo (1500) roughly to Stockfish UCI_Elo (minimum supported in SF19 is 1320)
        const sfElo = Math.max(1320, Math.min(2850, clampedElo));
        w.postMessage(`setoption name UCI_Elo value ${sfElo}`);
        w.postMessage(`position fen ${fen}`);
        w.postMessage(`go movetime ${movetime}`);
      });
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
