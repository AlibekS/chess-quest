// Minimal UCI driver for the Stockfish 19 build shipped in node_modules (full NNUE, multithreaded)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';

const require = createRequire(import.meta.url);

export class Engine {
  constructor({ threads = Math.max(1, os.cpus().length), hashMb = 256, variant = 'full', maxMs = 8000 } = {}) {
    this.maxMs = maxMs;
    const findEngine = require('stockfish/scripts/findEngine.js');
    this.proc = spawn(process.execPath, [findEngine(variant)], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.buf = '';
    this.listeners = new Set();
    this.proc.stdout.on('data', (d) => {
      this.buf += d.toString();
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        for (const l of [...this.listeners]) l(line);
      }
    });
    this.threads = threads;
    this.hashMb = hashMb;
  }
  send(cmd) {
    this.proc.stdin.write(cmd + '\n');
  }
  waitFor(pred) {
    return new Promise((resolve) => {
      const l = (line) => {
        if (pred(line)) {
          this.listeners.delete(l);
          resolve(line);
        }
      };
      this.listeners.add(l);
    });
  }
  async init() {
    this.send('uci');
    await this.waitFor((l) => l === 'uciok');
    this.send(`setoption name Threads value ${this.threads}`);
    this.send(`setoption name Hash value ${this.hashMb}`);
    this.send('isready');
    await this.waitFor((l) => l === 'readyok');
    return this;
  }
  async newGame() {
    this.send('ucinewgame');
    this.send('isready');
    await this.waitFor((l) => l === 'readyok');
  }
  /**
   * Analyse a position. Returns lines sorted by multipv: { move, pv, cp, mate } from the side to move's view.
   * limit: { depth } or { movetime } or { nodes }
   */
  async analyse(fen, { multipv = 1, depth, movetime, nodes, searchmoves } = {}) {
    this.send(`setoption name MultiPV value ${multipv}`);
    this.send(`position fen ${fen}`);
    const lines = new Map();
    const onInfo = (line) => {
      if (!line.startsWith('info ') || !line.includes(' pv ')) return;
      const t = line.split(' ');
      const get = (k) => {
        const i = t.indexOf(k);
        return i >= 0 ? t[i + 1] : undefined;
      };
      if (t.includes('lowerbound') || t.includes('upperbound')) return;
      const mpv = Number(get('multipv') ?? 1);
      const scoreIdx = t.indexOf('score');
      const kind = t[scoreIdx + 1];
      const val = Number(t[scoreIdx + 2]);
      const pv = t.slice(t.indexOf('pv') + 1);
      lines.set(mpv, {
        move: pv[0],
        pv,
        depth: Number(get('depth')),
        cp: kind === 'cp' ? val : null,
        mate: kind === 'mate' ? val : null,
      });
    };
    this.listeners.add(onInfo);
    let go = 'go';
    if (searchmoves?.length) go += ` searchmoves ${searchmoves.join(' ')}`;
    if (depth) go += ` depth ${depth}`;
    // Depth searches are capped in time: deep endgames can otherwise take minutes for one position
    const cap = movetime ?? (depth ? this.maxMs : undefined);
    if (cap) go += ` movetime ${cap}`;
    if (nodes) go += ` nodes ${nodes}`;
    this.send(go);
    // Safety net: never wait forever for a search (send `stop` if the time cap is overrun)
    const guard = cap ? setTimeout(() => this.send('stop'), cap + 3000) : null;
    await this.waitFor((l) => l.startsWith('bestmove'));
    if (guard) clearTimeout(guard);
    this.listeners.delete(onInfo);
    return [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  }
  quit() {
    this.send('quit');
    setTimeout(() => this.proc.kill(), 500);
  }
}

/** Score in centipawns from the side to move's view; mates mapped to ±(100000 - plies) */
export function scoreValue(line) {
  if (!line) return -Infinity;
  if (line.mate !== null) return line.mate > 0 ? 100000 - line.mate : -100000 - line.mate;
  return line.cp;
}
