#!/usr/bin/env node
/**
 * Builds the interactive scenes of every lesson from real Lichess puzzles (public/data/puzzles) that match the
 * lesson's themes and level, and keeps only lines that Stockfish confirms (best move, unique, winning).
 *
 *   node scripts/build-lesson-scenes.mjs [--depth 22] [--per-lesson 2]
 *
 * Rewrites interactiveScene in public/data/lessons-catalog.json. Scenes are single-move "find the key move"
 * exercises; the explanation shows the full engine-checked line.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';
import { Engine } from './lib-engine.mjs';
import { applyUci, verifyLine } from './lib-verify.mjs';

const args = process.argv.slice(2);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const DEPTH = argVal('--depth', 18);
const PER_LESSON = argVal('--per-lesson', 2);
const DATA = path.resolve(process.cwd(), 'public/data');

/** What the student is asked to find, per Lichess theme */
const THEME_TASK = {
  oneMove: 'Найдите ход, который сразу решает исход.',
  mateIn1: 'Поставьте мат в один ход.',
  mateIn2: 'Мат в два хода: найдите первый ход.',
  mateIn3: 'Мат в три хода: найдите первый ход.',
  hangingPiece: 'Одна из фигур соперника осталась без достаточной защиты. Найдите, как её выиграть.',
  backRankMate: 'Последняя горизонталь соперника слаба. Найдите решающий удар.',
  fork: 'Найдите двойной удар (вилку).',
  pin: 'Используйте связку.',
  skewer: 'Найдите сквозной удар: атака через ценную фигуру.',
  discoveredAttack: 'Найдите вскрытое нападение.',
  opening: 'Дебютная ошибка соперника. Как её наказать?',
  trappedPiece: 'Фигура соперника в ловушке. Найдите, как её поймать.',
  attraction: 'Завлеките фигуру соперника на роковое поле.',
  deflection: 'Отвлеките защитника от важного поля.',
  intermezzo: 'Не спешите с очевидным ходом: найдите промежуточный удар.',
  clearance: 'Освободите линию или поле для решающего удара.',
  long: 'Рассчитайте вариант на три хода вперёд и найдите первый ход.',
  pawnEndgame: 'Пешечный эндшпиль: найдите выигрывающий ход.',
  endgame: 'Эндшпиль: найдите точный ход.',
  advancedPawn: 'Далеко продвинутая пешка решает. Найдите путь.',
  promotion: 'Проведите пешку в ферзи.',
  middlegame: 'Миттельшпиль: найдите сильнейшее продолжение.',
  quietMove: 'Решает тихий ход без шаха и взятия. Найдите его.',
  sacrifice: 'Найдите жертву, которая окупается.',
  capturingDefender: 'Уничтожьте защитника ключевого поля.',
  defensiveMove: 'Соперник угрожает. Найдите единственную защиту.',
  exposedKing: 'Король соперника оголён. Атакуйте!',
  overloading: 'Одна фигура соперника защищает слишком много. Используйте перегрузку.',
  veryLong: 'Глубокий расчёт: найдите первый ход длинной комбинации.',
  xRayAttack: 'Используйте рентген: удар сквозь фигуру.',
  smotheredMate: 'Король заперт своими фигурами. Найдите спёртый мат.',
  zugzwang: 'Цугцванг: найдите ход, после которого любой ответ соперника ухудшает его позицию.',
  interference: 'Перекройте линию взаимодействия фигур соперника.',
  rookEndgame: 'Ладейный эндшпиль: найдите точный ход.',
  bishopEndgame: 'Слоновый эндшпиль: найдите точный ход.',
  knightEndgame: 'Коневый эндшпиль: найдите точный ход.',
  queenEndgame: 'Ферзевый эндшпиль: найдите точный ход.',
  doubleCheck: 'Найдите двойной шах.',
  master: 'Позиция из партии мастеров: найдите сильнейший ход.',
};

/** Lesson title keywords → preferred theme */
const TITLE_HINTS = [
  [/мат в 1|мат в один|mate in (1|one)\b/i, 'mateIn1'],
  [/мат в 2|мат в два|mate in (2|two)\b/i, 'mateIn2'],
  [/последн.. горизонт|8-й горизонт|линейн.. мат|back.?rank/i, 'backRankMate'],
  [/спёрт|сперт|smothered/i, 'smotheredMate'],
  [/двойной шах|double check/i, 'doubleCheck'],
  [/вилк|двойн.. удар|\bforks?\b|double attack/i, 'fork'],
  [/связк|\bpins?\b/i, 'pin'],
  [/сквозн|skewer/i, 'skewer'],
  [/рентген|x-?ray/i, 'xRayAttack'],
  [/вскрыт|discover/i, 'discoveredAttack'],
  [/отвлеч|deflect/i, 'deflection'],
  [/завлеч|decoy|attraction/i, 'attraction'],
  [/промежуточ|zwischenzug|intermezzo|in-between/i, 'intermezzo'],
  [/ловушк|trapp/i, 'trappedPiece'],
  [/перегруз|overload/i, 'overloading'],
  [/цугцванг|zugzwang/i, 'zugzwang'],
  [/оппозиц|пешечн|opposition|king and pawn|pawn endgame|key squares|square rule/i, 'pawnEndgame'],
  [/ладейн|лусен|филидор|rook endgame|lucena|philidor|vancura/i, 'rookEndgame'],
  [/слонов|bishop endgame|opposite.colou?red/i, 'bishopEndgame'],
  [/коне?в.. эндшпил|knight endgame/i, 'knightEndgame'],
  [/ферзев|queen endgame/i, 'queenEndgame'],
  [/проходн|превращ|passed pawn|promotion/i, 'advancedPawn'],
  [/жертв|sacrific/i, 'sacrifice'],
  [/уничтожени. защит|removing the defender|remove the defender/i, 'capturingDefender'],
  [/перекрыт|interference/i, 'interference'],
  [/освобожд|clearance/i, 'clearance'],
  [/защит|defensive|\bdefending\b|found an? \w+ defen[cs]e/i, 'defensiveMove'],
  [/тих|quiet move/i, 'quietMove'],
  [/висящ.. фигур|hanging piece|blunder/i, 'hangingPiece'],
];

function loadPool() {
  const dir = path.join(DATA, 'puzzles');
  const man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const pool = [];
  for (const f of ['core-pack.json', ...man.shards.map((s) => s.file)]) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const themesList = Array.isArray(raw) ? man.themes : raw.themes;
    for (const t of Array.isArray(raw) ? raw : raw.puzzles) {
      pool.push({ id: t[0], fen: t[1], moves: t[2].split(' '), rating: t[3], themes: t[4].map((i) => themesList[i]) });
    }
  }
  return pool;
}

/** Deterministic shuffle so reruns pick the same puzzles */
function seededShuffle(arr, seed) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function sanLine(fen, moves) {
  const c = new Chess(fen);
  const out = [];
  for (const [i, uci] of moves.entries()) {
    const mv = applyUci(c, uci);
    if (!mv) break;
    const num = c.moveNumber() - (c.turn() === 'w' ? 1 : 0);
    out.push(mv.color === 'w' ? `${num}. ${mv.san}` : i === 0 ? `${num}… ${mv.san}` : mv.san);
  }
  return out.join(' ');
}

function buildScene(p, theme) {
  const c = new Chess(p.fen);
  const setup = applyUci(c, p.moves[0]);
  const fen = c.fen();
  const solverWhite = c.turn() === 'w';
  const key = p.moves[1];
  const line = sanLine(fen, p.moves.slice(1));
  const task = THEME_TASK[theme] ?? 'Найдите сильнейший ход.';
  return {
    fen,
    prompt: `${solverWhite ? 'Белые' : 'Чёрные'} начинают. Соперник только что сыграл ${setup.san}. ${task}`,
    expectedUci: key,
    acceptUci: [],
    arrows: [[key.slice(0, 2), key.slice(2, 4)]],
    explanation: `Решение (проверено Stockfish): ${line}. Задача Lichess #${p.id}, рейтинг ${p.rating}.`,
    lichessId: p.id,
    setupUci: p.moves[0],
    theme,
  };
}

const cat = JSON.parse(fs.readFileSync(path.join(DATA, 'lessons-catalog.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(DATA, 'puzzles/manifest.json'), 'utf8'));
const LIMIT = argVal('--limit', Infinity); // for a quick trial run on the first N lessons
// --lessons id1,id2: rebuild only these lessons (puzzles used by the other lessons stay excluded)
const ONLY_LESSONS = args.includes('--lessons') ? new Set(args[args.indexOf('--lessons') + 1].split(',')) : null;
const pool = loadPool();
const used = new Set();
if (ONLY_LESSONS) {
  for (const l of cat.lessons) {
    if (ONLY_LESSONS.has(l.id)) continue;
    for (const st of l.interactiveScene?.steps ?? []) if (st.lichessId) used.add(st.lichessId);
  }
}
const engine = await new Engine({ maxMs: argVal('--max-ms', 1500) }).init();
let rejected = 0;

for (const [li, lesson] of cat.lessons.entries()) {
  if (li >= LIMIT) break;
  if (ONLY_LESSONS && !ONLY_LESSONS.has(lesson.id)) continue;
  const [lo, hi] = lesson.levelRange ?? [1000, 1600];
  // levelRange is on the chess.com scale; Lichess puzzle ratings run ~250-350 higher
  const minR = Math.max(900, lo + 250);
  const maxR = Math.max(minR + 300, hi + 400);
  const preferred = TITLE_HINTS.find(([re]) => re.test(lesson.title))?.[1];
  const themes = [...new Set([preferred, ...lesson.themes].filter(Boolean))];
  const rotated = [...themes.slice(li % themes.length), ...themes.slice(0, li % themes.length)];
  const order = preferred ? [preferred, ...rotated.filter((t) => t !== preferred)] : rotated;

  const scenes = [];
  for (const theme of order) {
    if (scenes.length >= PER_LESSON) break;
    const cands = seededShuffle(
      pool.filter(
        (p) => !used.has(p.id) && p.rating >= minR && p.rating <= maxR && p.themes.includes(theme) && p.moves.length <= 6
      ),
      li * 7919 + theme.length
    ).slice(0, 12);
    for (const p of cands) {
      const goal = theme === 'defensiveMove' ? 'equalize' : 'win';
      const res = await verifyLine(engine, p.fen, p.moves, { setup: true, goal, strictUnique: true, depth: DEPTH });
      if (!res.ok) {
        rejected++;
        continue;
      }
      used.add(p.id);
      scenes.push(buildScene(p, theme));
      break;
    }
  }
  if (scenes.length === 0) {
    console.error(`!! ${lesson.id}: no verified puzzle found, scene left unchanged`);
    continue;
  }
  const label = (t) => manifest.themeLabelsRu?.[t] ?? t;
  lesson.interactiveScene = {
    title: [...new Set(scenes.map((s) => label(s.theme)))].join(' · '),
    steps: scenes.map(({ theme, ...s }) => s),
  };
  console.log(`${lesson.id}: ${scenes.map((s) => `${s.theme}#${s.lichessId}`).join(', ')}`);
}
engine.quit();

fs.writeFileSync(path.join(DATA, 'lessons-catalog.json'), JSON.stringify(cat, null, 2));
console.log(`Done. Rejected by the engine: ${rejected} candidate puzzles.`);
