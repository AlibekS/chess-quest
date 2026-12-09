// Engine verification of puzzle lines, shared by verify-content.mjs and build-lesson-scenes.mjs
import { Chess } from 'chess.js';
import { scoreValue } from './lib-engine.mjs';

export const WIN_CP = 200; // a "winning" puzzle must keep at least +2 pawns (or mate)
const UNIQUE_GAP_CP = 150; // the second best first move must be at least 1.5 pawns worse...
const SECOND_MAX_CP = 150; // ...or no longer winning

export const fmt = (line) => (!line ? '—' : line.mate !== null ? `#${line.mate}` : `${line.cp > 0 ? '+' : ''}${(line.cp / 100).toFixed(2)}`);

export function applyUci(chess, uci) {
  try {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return null;
  }
}

/**
 * Value of a specific move from the mover's point of view. Taken from multipv if present; otherwise the move is
 * played and the resulting position analysed (a single-move `go searchmoves` never returns in this build).
 */
export async function moveValue(engine, fen, uci, lines, depth) {
  const hit = lines.find((l) => l.move === uci);
  if (hit) return hit;
  const c = new Chess(fen);
  if (!applyUci(c, uci)) return null;
  if (c.isCheckmate()) return { move: uci, pv: [uci], cp: null, mate: 1 };
  if (c.isDraw() || c.isStalemate()) return { move: uci, pv: [uci], cp: 0, mate: null };
  const [reply] = await engine.analyse(c.fen(), { depth });
  if (!reply) return { move: uci, pv: [uci], cp: 0, mate: null };
  let mate = null;
  if (reply.mate !== null) mate = reply.mate > 0 ? -reply.mate : -reply.mate + 1;
  return { move: uci, pv: [uci, ...reply.pv], cp: reply.cp === null ? null : -reply.cp, mate, depth: reply.depth };
}

/**
 * Verify a puzzle line. Returns { ok, errors, warnings }.
 *  setup: moves[0] is the opponent's move (Lichess format)
 *  goal: 'win' (solver keeps >= +2 or mates), 'equalize' (>= -0.5), 'any'
 *  strictUnique: the first solver move must be the only good move
 */
export async function verifyLine(engine, fen, moves, { setup = true, goal = 'win', strictUnique = true, depth = 22 } = {}) {
  const errors = [];
  const warnings = [];
  const err = (m) => errors.push(m);
  const warn = (m) => warnings.push(m);
  let chess;
  try {
    chess = new Chess(fen);
  } catch (e) {
    return { ok: false, errors: [`invalid FEN (${e.message})`], warnings };
  }
  await engine.newGame();
  const startIdx = setup ? 1 : 0;
  if (setup && !applyUci(chess, moves[0])) return { ok: false, errors: [`setup move ${moves[0]} is illegal`], warnings };
  for (let i = startIdx; i < moves.length; i++) {
    const uci = moves[i];
    const solverTurn = (i - startIdx) % 2 === 0;
    const before = chess.fen();
    const legal = chess.moves({ verbose: true }).map((m) => m.lan);
    if (!legal.includes(uci)) {
      err(`move ${i} ${uci} is illegal in ${before}`);
      break;
    }
    // A mating move is always right (the app accepts any mate)
    const probe = new Chess(before);
    applyUci(probe, uci);
    if (probe.isCheckmate()) {
      applyUci(chess, uci);
      if (i !== moves.length - 1) err(`move ${i} ${uci} mates but the line continues`);
      break;
    }
    const lines = await engine.analyse(before, { multipv: 2, depth });
    const best = lines[0];
    const mine = await moveValue(engine, before, uci, lines, depth);
    const bestV = scoreValue(best);
    const mineV = scoreValue(mine);
    if (solverTurn) {
      const isBest = best.move === uci || mineV >= bestV - (best.mate !== null ? 0 : 25);
      if (!isBest) err(`solver move ${i} ${uci} (${fmt(mine)}) is not best: engine plays ${best.move} (${fmt(best)}) in ${before}`);
      if (goal === 'win' && mineV < WIN_CP) err(`solver move ${i} ${uci} does not win (${fmt(mine)}) in ${before}`);
      if (goal === 'equalize' && mineV < -50) err(`solver move ${i} ${uci} does not hold (${fmt(mine)}) in ${before}`);
      // Uniqueness: an equally good alternative would be rejected by the app
      const alt = lines.find((l) => l.move !== uci);
      if (alt) {
        const altV = scoreValue(alt);
        const altMates = alt.mate !== null && alt.mate > 0;
        const ambiguous =
          (mine.mate !== null && mine.mate > 0 && altMates) || // two mating continuations
          (mine.mate === null && altV > mineV - UNIQUE_GAP_CP && altV >= SECOND_MAX_CP); // two winning moves
        if (ambiguous) {
          const msg = `solver move ${i} ${uci} (${fmt(mine)}) is not unique: ${alt.move} (${fmt(alt)}) is also good in ${before}`;
          if (strictUnique && i === startIdx) err(msg);
          else warn(msg);
        }
      }
    } else if (bestV > -300 && mineV < bestV - (best.mate !== null ? 0 : 60)) {
      // The defence only matters while the defender is not already lost: in a lost position Lichess may pick a
      // reply that loses a little faster, which does not change the solver's task
      err(`opponent reply ${i} ${uci} (${fmt(mine)}) is not the best defence ${best.move} (${fmt(best)}) in ${before}`);
    }
    applyUci(chess, uci);
  }
  return { ok: errors.length === 0, errors, warnings };
}
