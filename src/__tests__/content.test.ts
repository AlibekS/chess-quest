import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';

/**
 * Fast structural checks of the handcrafted chess content (no engine). The engine check of the same content
 * (best moves, uniqueness, winning score) is `npm run verify:content`.
 */
const DATA = path.resolve(__dirname, '../../public/data');

function playLine(fen: string, moves: string[]): { ok: boolean; error?: string; chess: Chess } {
  const chess = new Chess(fen);
  for (const [i, uci] of moves.entries()) {
    try {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      return { ok: false, error: `move ${i} ${uci} is illegal in ${chess.fen()}`, chess };
    }
  }
  return { ok: true, chess };
}

describe('Event content', () => {
  const dir = path.join(DATA, 'events');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const ev = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));

    it(`${file}: prologue puzzles are legal Lichess-format lines`, () => {
      for (const pz of ev.prologue?.puzzles ?? []) {
        expect(pz.moves.length, pz.id).toBeGreaterThanOrEqual(2);
        // setup move + solver moves alternating with replies: the solver always plays the last move
        expect(pz.moves.length % 2, `${pz.id} must end with a solver move`).toBe(0);
        const res = playLine(pz.fen, pz.moves);
        expect(res.error, pz.id).toBeUndefined();
      }
    });

    it(`${file}: boss stage positions are legal`, () => {
      for (const st of ev.boss?.stages ?? []) {
        if (!st.fen || st.fen === 'start') continue;
        expect(() => new Chess(st.fen), `stage ${st.stage}`).not.toThrow();
        expect(new Chess(st.fen).isGameOver(), `stage ${st.stage}`).toBe(false);
      }
    });
  }
});

describe('Lesson scenes', () => {
  const cat = JSON.parse(fs.readFileSync(path.join(DATA, 'lessons-catalog.json'), 'utf8'));
  it('every scene move (and accepted alternative) is legal', () => {
    for (const lesson of cat.lessons) {
      for (const step of lesson.interactiveScene?.steps ?? []) {
        for (const uci of [step.expectedUci, ...(step.acceptUci ?? [])]) {
          const res = playLine(step.fen, [uci]);
          expect(res.error, `${lesson.id}: ${step.fen}`).toBeUndefined();
        }
        for (const [from, to] of step.arrows ?? []) {
          expect(/^[a-h][1-8]$/.test(from) && /^[a-h][1-8]$/.test(to), `${lesson.id} arrow ${from}${to}`).toBe(true);
        }
      }
    }
  });
});
