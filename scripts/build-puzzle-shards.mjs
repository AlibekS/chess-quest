#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { Chess } from 'chess.js';

const OUT_DIR = path.resolve(process.cwd(), 'public/data/puzzles');
const SOURCE_URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';

const BUCKETS = [
  { id: '900-1199', min: 900, max: 1199, cap: 18000 },
  { id: '1200-1399', min: 1200, max: 1399, cap: 26000 },
  { id: '1400-1599', min: 1400, max: 1599, cap: 32000 },
  { id: '1600-1799', min: 1600, max: 1799, cap: 38000 },
  { id: '1800-1999', min: 1800, max: 1999, cap: 42000 },
  { id: '2000-2199', min: 2000, max: 2199, cap: 34000 },
  { id: '2200-2600', min: 2200, max: 2600, cap: 25000 },
];

const TARGET_THEMES = [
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
  'mateIn1',
  'mateIn2',
  'mateIn3',
  'mateIn4',
  'backRankMate',
  'smotheredMate',
  'exposedKing',
  'rookEndgame',
  'pawnEndgame',
  'queenEndgame',
  'bishopEndgame',
  'knightEndgame',
  'advancedPawn',
  'promotion',
  'defensiveMove',
  'opening',
  'middlegame',
  'endgame',
  'long',
  'veryLong',
  'doubleCheck',
  'capturingDefender',
  'overloading',
  'master',
  'short',
  'oneMove',
];

const REQUIRED_QUOTA_THEMES = [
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
  'mateIn1',
  'mateIn2',
  'mateIn3',
  'mateIn4',
  'backRankMate',
  'smotheredMate',
  'exposedKing',
  'rookEndgame',
  'pawnEndgame',
  'queenEndgame',
  'bishopEndgame',
  'knightEndgame',
  'advancedPawn',
  'promotion',
  'defensiveMove',
  'opening',
  'middlegame',
  'endgame',
  'long',
  'veryLong',
];

const THEME_LABELS_RU = {
  fork: 'Вилка',
  pin: 'Связка',
  skewer: 'Сквозной удар',
  discoveredAttack: 'Вскрытое нападение',
  deflection: 'Отвлечение',
  attraction: 'Завлечение',
  interference: 'Перекрытие',
  xRayAttack: 'Рентген',
  intermezzo: 'Промежуточный ход',
  clearance: 'Освобождение линии',
  trappedPiece: 'Ловушка фигуры',
  hangingPiece: 'Висящая фигура',
  sacrifice: 'Жертва',
  quietMove: 'Тихий ход',
  zugzwang: 'Цугцванг',
  mateIn1: 'Мат в 1 ход',
  mateIn2: 'Мат в 2 хода',
  mateIn3: 'Мат в 3 хода',
  mateIn4: 'Мат в 4 хода',
  backRankMate: 'Мат по 8-й горизонтали',
  smotheredMate: 'Спёртый мат',
  exposedKing: 'Оголённый король',
  rookEndgame: 'Ладейный эндшпиль',
  pawnEndgame: 'Пешечный эндшпиль',
  queenEndgame: 'Ферзевый эндшпиль',
  bishopEndgame: 'Слоновый эндшпиль',
  knightEndgame: 'Коневый эндшпиль',
  advancedPawn: 'Проходная пешка',
  promotion: 'Превращение пешки',
  defensiveMove: 'Защитный ход',
  opening: 'Дебют',
  middlegame: 'Миттельшпиль',
  endgame: 'Эндшпиль',
  long: 'Расчёт (3 хода)',
  veryLong: 'Глубокий расчёт (4+ хода)',
  doubleCheck: 'Двойной шах',
  capturingDefender: 'Уничтожение защитника',
  overloading: 'Перегрузка',
  master: 'Из партий мастеров',
  short: 'Короткая комбинация',
  oneMove: 'В 1 ход',
};

function getBucket(rating) {
  return BUCKETS.find((b) => rating >= b.min && rating <= b.max) || null;
}

async function verifyShards() {
  const manifestPath = path.join(OUT_DIR, 'manifest.json');
  const corePath = path.join(OUT_DIR, 'core-pack.json');
  if (!fs.existsSync(manifestPath) || !fs.existsSync(corePath)) {
    console.error('Missing manifest.json or core-pack.json');
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const core = JSON.parse(fs.readFileSync(corePath, 'utf8'));

  console.log(`Total puzzles in manifest: ${manifest.totalPuzzles}`);
  console.log(`Core pack puzzles: ${core.puzzles.length}`);

  if (manifest.totalPuzzles < 200000) {
    console.error(`Expected >= 200000 puzzles, got ${manifest.totalPuzzles}`);
    process.exit(1);
  }

  const missingQuotas = [];
  for (const t of REQUIRED_QUOTA_THEMES) {
    const cnt = manifest.themeCounts1000to2400?.[t] ?? 0;
    if (cnt < 500) {
      missingQuotas.push(`${t}=${cnt}`);
    }
  }
  if (missingQuotas.length > 0) {
    console.error(`Themes with < 500 puzzles in 1000-2400: ${missingQuotas.join(', ')}`);
    process.exit(1);
  }

  let verifiedCount = 0;
  let invalidCount = 0;
  const checkPuzzle = (tuple) => {
    const [id, fen, movesStr] = tuple;
    try {
      const chess = new Chess(fen);
      const moves = movesStr.split(' ');
      if (moves.length < 2) return false;
      for (const uci of moves) {
        const from = uci.slice(0, 2);
        const to = uci.slice(2, 4);
        const promotion = uci.length > 4 ? uci[4] : undefined;
        const m = chess.move({ from, to, promotion });
        if (!m) return false;
      }
      return true;
    } catch {
      console.error('Invalid puzzle:', id);
      return false;
    }
  };

  for (const p of core.puzzles.slice(0, 300)) {
    if (checkPuzzle(p)) verifiedCount++;
    else invalidCount++;
  }

  for (const shard of manifest.shards.slice(0, 5)) {
    const data = JSON.parse(fs.readFileSync(path.join(OUT_DIR, shard.file), 'utf8'));
    for (const p of data.slice(0, 100)) {
      if (checkPuzzle(p)) verifiedCount++;
      else invalidCount++;
    }
  }

  if (invalidCount > 0) {
    console.error(`Found ${invalidCount} invalid FEN/move tuples`);
    process.exit(1);
  }

  console.log(`VERIFICATION PASSED: ${manifest.totalPuzzles} puzzles, all ${REQUIRED_QUOTA_THEMES.length} themes >= 500 (1000-2400), ${verifiedCount} sampled chess.js checks 100% valid.`);
}

async function buildShards() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // Remove old shards
  for (const f of fs.readdirSync(OUT_DIR)) {
    if (f.endsWith('.json')) fs.unlinkSync(path.join(OUT_DIR, f));
  }

  const themeIndexMap = new Map(TARGET_THEMES.map((t, i) => [t, i]));
  const bucketRows = new Map(BUCKETS.map((b) => [b.id, []]));
  const themeCounts = {};
  const themeCounts1000to2400 = {};
  for (const t of TARGET_THEMES) {
    themeCounts[t] = 0;
    themeCounts1000to2400[t] = 0;
  }

  let totalCollected = 0;
  let totalScanned = 0;
  const TARGET_TOTAL = 212000;
  const MIN_THEME_QUOTA = 600;

  console.log('Streaming Lichess CC0 Puzzle DB...');
  const pipeline = spawn('bash', [
    '-c',
    `curl -sL "${SOURCE_URL}" | zstd -dc --no-progress`,
  ]);

  let stderrData = '';
  pipeline.stderr.on('data', (d) => {
    stderrData += d.toString();
  });

  const rl = readline.createInterface({
    input: pipeline.stdout,
    crlfDelay: Infinity,
  });

  const allQuotasMet = () => {
    if (totalCollected < TARGET_TOTAL) return false;
    return REQUIRED_QUOTA_THEMES.every((t) => themeCounts1000to2400[t] >= MIN_THEME_QUOTA);
  };

  for await (const line of rl) {
    if (totalScanned === 0 && line.startsWith('PuzzleId,')) {
      totalScanned++;
      continue;
    }
    totalScanned++;
    const parts = line.split(',');
    if (parts.length < 8) continue;

    const id = parts[0];
    const fen = parts[1];
    const movesStr = parts[2];
    const rating = parseInt(parts[3], 10);
    const popularity = parseInt(parts[5], 10);
    const themesRaw = parts[7];

    if (Number.isNaN(rating) || rating < 900 || rating > 2600) continue;

    const bucket = getBucket(rating);
    if (!bucket) continue;

    const themes = themesRaw.split(' ').filter((t) => themeIndexMap.has(t));
    if (themes.length === 0) continue;

    const needsThemeQuota =
      rating >= 1000 &&
      rating <= 2400 &&
      themes.some((t) => REQUIRED_QUOTA_THEMES.includes(t) && themeCounts1000to2400[t] < MIN_THEME_QUOTA);

    const rows = bucketRows.get(bucket.id);
    const bucketHasSpace = rows.length < bucket.cap;

    if (!needsThemeQuota) {
      if (!bucketHasSpace) continue;
      if (popularity < 55) continue;
    } else {
      // Allow slightly lower popularity if filling rare theme quota (like zugzwang or smotheredMate)
      if (popularity < 15) continue;
      if (rows.length >= bucket.cap + 2500) continue;
    }

    const themeIndices = themes.map((t) => themeIndexMap.get(t));
    rows.push([id, fen, movesStr, rating, themeIndices]);
    totalCollected++;

    for (const t of themes) {
      themeCounts[t]++;
      if (rating >= 1000 && rating <= 2400) {
        themeCounts1000to2400[t]++;
      }
    }

    if (totalScanned % 500000 === 0) {
      const pendingThemes = REQUIRED_QUOTA_THEMES.filter((t) => themeCounts1000to2400[t] < MIN_THEME_QUOTA);
      console.log(
        `Scanned ${(totalScanned / 1e6).toFixed(1)}M | Collected ${totalCollected} | Pending quotas: ${pendingThemes.length} (${pendingThemes.slice(0, 5).join(',')})`
      );
    }

    if (allQuotasMet() || (totalScanned > 4200000 && totalCollected >= 205000)) {
      rl.close();
      pipeline.kill('SIGTERM');
      break;
    }
  }

  // Write shards (~5000 puzzles per shard)
  const SHARD_SIZE = 5000;
  const shardsMeta = [];
  const corePuzzles = [];

  for (const bucket of BUCKETS) {
    const rows = bucketRows.get(bucket.id);
    // Sort lightly by rating inside bucket for smoother range queries
    rows.sort((a, b) => a[3] - b[3]);

    // Pick balanced core pack samples for instant offline play
    const step = Math.max(1, Math.floor(rows.length / 420));
    for (let i = 0; i < rows.length && corePuzzles.length < 2800; i += step) {
      if (rows[i][3] >= 1150 && rows[i][3] <= 2350) {
        corePuzzles.push(rows[i]);
      }
    }

    let chunkIdx = 0;
    for (let i = 0; i < rows.length; i += SHARD_SIZE) {
      const slice = rows.slice(i, i + SHARD_SIZE);
      const fileName = `shard-${bucket.id}-${chunkIdx}.json`;
      fs.writeFileSync(path.join(OUT_DIR, fileName), JSON.stringify(slice));
      shardsMeta.push({
        file: fileName,
        bucket: bucket.id,
        minRating: slice[0][3],
        maxRating: slice[slice.length - 1][3],
        count: slice.length,
      });
      chunkIdx++;
    }
  }

  fs.writeFileSync(
    path.join(OUT_DIR, 'core-pack.json'),
    JSON.stringify({
      themes: TARGET_THEMES,
      puzzles: corePuzzles,
    })
  );

  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    totalPuzzles: totalCollected,
    themes: TARGET_THEMES,
    themeLabelsRu: THEME_LABELS_RU,
    buckets: BUCKETS.map((b) => ({ id: b.id, min: b.min, max: b.max, count: bucketRows.get(b.id).length })),
    themeCounts,
    themeCounts1000to2400,
    shards: shardsMeta,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Built ${shardsMeta.length} shards + core-pack (${corePuzzles.length}). Total puzzles: ${totalCollected}`);
  if (stderrData.trim()) {
    console.log('Pipeline notes:', stderrData.trim().slice(0, 300));
  }
}

if (process.argv.includes('--verify')) {
  await verifyShards();
} else {
  await buildShards();
  await verifyShards();
}
