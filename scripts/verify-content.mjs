#!/usr/bin/env node
/**
 * Engine check of every handcrafted chess position in the app (event puzzles, boss endgames, lesson scenes)
 * plus a random sample of the Lichess puzzle shards.
 *
 *   npm run verify:content                 # full check, exits with code 1 on any error
 *   npm run verify:content -- --sample 400 # size of the Lichess shard sample (default 200, 0 = skip)
 *   npm run verify:content -- --depth 24   # search depth per position (default 22)
 *   npm run verify:content -- --write      # store the engine-approved alternatives (acceptUci) of lesson scenes
 *   npm run verify:content -- --only events # just one part: events | scenes | shards
 *
 * Rules for a puzzle line (Lichess format: moves[0] is the opponent's move that sets up the puzzle):
 *  - every move is legal;
 *  - every solver move is the engine's best move (or an equally fast mate) and keeps a winning/target score;
 *  - the first solver move is unique: the second best move must be clearly worse (otherwise two answers are
 *    correct and the puzzle would reject a good move); later moves may have alternatives only if they mate;
 *  - every opponent reply is the engine's best defence (it may tie with another move).
 */
import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';
import { Engine, scoreValue } from './lib-engine.mjs';
import { WIN_CP, fmt, moveValue, verifyLine } from './lib-verify.mjs';

const args = process.argv.slice(2);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const DEPTH = argVal('--depth', 22);
const SAMPLE = argVal('--sample', 200);
const WRITE = args.includes('--write');
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const part = (name) => !ONLY || ONLY === name;
const ROOT = path.resolve(process.cwd(), 'public/data');

const SCENE_TOLERANCE_CP = 35; // lesson scene: any move within this of the best counts as correct

const errors = [];
const warnings = [];
const err = (where, msg) => errors.push(`${where}: ${msg}`);
const warn = (where, msg) => warnings.push(`${where}: ${msg}`);

async function checkLine(engine, where, fen, moves, opts) {
  const res = await verifyLine(engine, fen, moves, { depth: DEPTH, ...opts });
  res.errors.forEach((m) => err(where, m));
  res.warnings.forEach((m) => warn(where, m));
  return res.ok;
}

async function verifyEvents(engine) {
  const dir = path.join(ROOT, 'events');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const ev = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    for (const pz of ev.prologue?.puzzles ?? []) {
      await checkLine(engine, `${file} prologue ${pz.id} «${pz.title}»`, pz.fen, pz.moves, { setup: true });
    }
    for (const st of ev.boss?.stages ?? []) {
      if (!st.fen || st.fen === 'start') continue;
      const where = `${file} boss stage ${st.stage}`;
      let c;
      try {
        c = new Chess(st.fen);
      } catch (e) {
        err(where, `invalid FEN (${e.message})`);
        continue;
      }
      await engine.newGame();
      const [best] = await engine.analyse(st.fen, { depth: DEPTH + 4 });
      const v = scoreValue(best) * (c.turn() === 'w' ? 1 : -1); // white's view; the player is white
      if (st.goal === 'win_or_draw' && v < -60) err(where, `player is lost at the start (${fmt(best)} for side to move)`);
      if (st.goal === 'win' && v < WIN_CP) err(where, `position is not winning for the player (${fmt(best)})`);
      console.log(`  ${where}: ${fmt(best)} best ${best.move}`);
    }
  }
}

async function verifyLessonScenes(engine) {
  const file = path.join(ROOT, 'lessons-catalog.json');
  const cat = JSON.parse(fs.readFileSync(file, 'utf8'));
  const cache = new Map();
  for (const lesson of cat.lessons) {
    for (const [si, step] of (lesson.interactiveScene?.steps ?? []).entries()) {
      const key = `${step.fen}|${step.expectedUci}`;
      if (!cache.has(key)) {
        const where = `lesson scene «${step.prompt.slice(0, 60)}…» (${step.fen})`;
        let accept = null;
        try {
          const c = new Chess(step.fen);
          const legal = c.moves({ verbose: true }).map((m) => m.lan);
          if (!legal.includes(step.expectedUci)) err(where, `expected move ${step.expectedUci} is illegal`);
          else {
            await engine.newGame();
            const lines = await engine.analyse(step.fen, { multipv: Math.min(5, legal.length), depth: DEPTH });
            const bestV = scoreValue(lines[0]);
            const mine = await moveValue(engine, step.fen, step.expectedUci, lines, DEPTH);
            const tol = lines[0].mate !== null ? 0 : SCENE_TOLERANCE_CP;
            if (scoreValue(mine) < bestV - tol && !(mine.mate !== null && mine.mate > 0 && lines[0].mate > 0)) {
              err(where, `expected ${step.expectedUci} (${fmt(mine)}) but best is ${lines[0].move} (${fmt(lines[0])})`);
            }
            accept = lines
              .filter((l) => {
                if (l.move === step.expectedUci) return false;
                if (lines[0].mate !== null && lines[0].mate > 0) return l.mate !== null && l.mate > 0 && l.mate <= lines[0].mate + 2;
                return scoreValue(l) >= Math.max(bestV - SCENE_TOLERANCE_CP, scoreValue(mine) - SCENE_TOLERANCE_CP);
              })
              .map((l) => l.move);
            console.log(`  scene ${step.fen} ${step.expectedUci}: ${fmt(mine)}; best ${lines[0].move} ${fmt(lines[0])}; also ok: ${accept.join(' ') || '—'}`);
          }
        } catch (e) {
          err(where, `invalid FEN (${e.message})`);
        }
        cache.set(key, accept);
      }
      const accept = cache.get(key);
      if (WRITE && accept) lesson.interactiveScene.steps[si].acceptUci = accept;
    }
  }
  if (WRITE) {
    fs.writeFileSync(file, JSON.stringify(cat, null, 2));
    console.log('  lesson catalog updated with acceptUci');
  }
}

async function verifyShardSample(engine) {
  if (!SAMPLE) return;
  const dir = path.join(ROOT, 'puzzles');
  const man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const files = ['core-pack.json', ...man.shards.map((s) => s.file)];
  const pool = [];
  for (const f of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const tuples = Array.isArray(raw) ? raw : raw.puzzles;
    for (let k = 0; k < Math.max(1, Math.round(SAMPLE / files.length)); k++) {
      pool.push({ file: f, t: tuples[Math.floor(Math.random() * tuples.length)] });
    }
  }
  let bad = 0;
  const before = errors.length;
  for (const { file, t } of pool) {
    const ok = await checkLine(engine, `${file} ${t[0]}`, t[1], t[2].split(' '), { setup: true, goal: 'any', strictUnique: false });
    if (!ok) bad++;
  }
  // Lichess puzzles were generated with a different engine/depth: report them, but don't fail the run on a few
  const shardErrors = errors.splice(before);
  shardErrors.forEach((e) => warn('shard', e));
  console.log(`  Lichess shard sample: ${pool.length - bad}/${pool.length} lines confirmed by the engine`);
  if (bad / pool.length > 0.05) err('shards', `${bad} of ${pool.length} sampled puzzles failed the engine check`);
}

const engine = await new Engine().init();
console.log(`Stockfish check, depth ${DEPTH}`);
if (part('events')) {
  console.log('Events…');
  await verifyEvents(engine);
}
if (part('scenes')) {
  console.log('Lesson scenes…');
  await verifyLessonScenes(engine);
}
if (part('shards')) {
  console.log('Lichess puzzle shards…');
  await verifyShardSample(engine);
}
engine.quit();

if (warnings.length) console.log(`\nWarnings (${warnings.length}):\n- ` + warnings.join('\n- '));
if (errors.length) {
  console.log(`\nErrors (${errors.length}):\n- ` + errors.join('\n- '));
  process.exit(1);
}
console.log('\nAll positions verified.');
