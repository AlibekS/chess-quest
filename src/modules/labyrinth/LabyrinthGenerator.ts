import type { LabyrinthNode, LabyrinthRelic, LabyrinthRun, RoomType } from '../../types/models';

export const LABYRINTH_RELICS: LabyrinthRelic[] = [
  {
    id: 'relic-caissa-shield',
    name: 'Щит Каиссы',
    description: 'Прощает 1 ошибку в задаче без потери ОЗ на каждом этаже.',
    effectType: 'shield_error',
  },
  {
    id: 'relic-tal-hourglass',
    name: 'Песочные часы Таля',
    description: 'Даёт +30 секунд на часах в ловушках и против боссов этажей.',
    effectType: 'extra_time',
  },
  {
    id: 'relic-xray-lens',
    name: 'Око рентгена',
    description: 'Подсвечивает стартовую фигуру тактики 1 раз за этаж без штрафа.',
    effectType: 'xray_hint',
  },
  {
    id: 'relic-golden-crown',
    name: 'Золотая ладья',
    description: '+50% монет «Знания» из всех сундуков и наград Лабиринта.',
    effectType: 'double_coins',
  },
  {
    id: 'relic-warm-hearth',
    name: 'Угли гроссмейстера',
    description: 'Костры восстанавливают на +1 ОЗ больше.',
    effectType: 'heal_campfire',
  },
];

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ROOM_META: Record<RoomType, { title: string; description: string; coins: number }> = {
  start: { title: 'Врата Лабиринта', description: 'Точка входа на этаж. Выберите путь дальше.', coins: 0 },
  puzzle: { title: 'Зал тактики', description: 'Боевая задача на твой актуальный рейтинг.', coins: 18 },
  spar: { title: 'Тень соперника', description: 'Короткая партия-схватка с форой в несколько фигур или дебютной табией.', coins: 30 },
  endgame: { title: 'Крепость эндшпиля', description: 'Выиграй или удержи ничью в тонком окончании.', coins: 24 },
  find_blunder: { title: 'Комната расследования', description: 'Найди зевок в реальной позиции и накажи его.', coins: 22 },
  blindfold: { title: 'Зал слепого тумана', description: 'Реши задачу, пока фигуры растворяются в дымке.', coins: 28 },
  trap_timed: { title: 'Ловушка с таймером', description: 'Успей найти тактический удар за 40 секунд!', coins: 25 },
  treasure: { title: 'Запечатанная сокровищница', description: 'Сундук с реликвией и монетами (нужен ключ из уроков или можно обойти другим коридором).', coins: 65 },
  merchant: { title: 'Странствующий торговец', description: 'Обменяй золото забега на реликвию или восстановление ОЗ.', coins: 0 },
  campfire: { title: 'Костёр передышки', description: 'Восстанови 1 ОЗ и закрепи тему своего слабого места.', coins: 12 },
  minigame_knight: { title: 'Танец коня', description: 'Мини-игра: доберись конём через ключевые клетки за минимум ходов.', coins: 26 },
  minigame_coords: { title: 'Координатный снайпер', description: 'Мини-игра: отметь 8 координат полей за 25 секунд.', coins: 22 },
  minigame_pawns: { title: 'Охота на пешки', description: 'Мини-игра: забери все чёрные пешки ферзём без единого холостого хода.', coins: 24 },
  boss: { title: 'Страж этажа', description: 'Финальный поединок этажа за выход на следующий уровень и редкий лут.', coins: 85 },
};

const POOL_ROOMS: RoomType[] = [
  'puzzle',
  'endgame',
  'find_blunder',
  'trap_timed',
  'blindfold',
  'minigame_knight',
  'minigame_coords',
  'minigame_pawns',
  'spar',
  'campfire',
  'merchant',
];

export function generateLabyrinthFloor(seed: number, floor: number): LabyrinthNode[] {
  const rng = mulberry32(seed + floor * 7919);
  const rowsCount = 7; // 0 (start) .. 6 (boss)
  const nodes: LabyrinthNode[] = [];
  const rowNodes: LabyrinthNode[][] = [];

  for (let r = 0; r < rowsCount; r++) {
    const colCount = r === 0 || r === rowsCount - 1 ? 1 : r === 3 ? 3 : 2;
    const currentRow: LabyrinthNode[] = [];
    for (let c = 0; c < colCount; c++) {
      let type: RoomType;
      if (r === 0) {
        type = 'start';
      } else if (r === rowsCount - 1) {
        type = 'boss';
      } else if (r === 3 && c === colCount - 1) {
        type = 'treasure';
      } else if (r === 4 && c === 0) {
        type = 'campfire';
      } else {
        const pick = POOL_ROOMS[Math.floor(rng() * POOL_ROOMS.length)];
        type = pick;
      }

      const meta = ROOM_META[type];
      const node: LabyrinthNode = {
        id: `f${floor}-r${r}-c${c}`,
        floor,
        row: r,
        col: c,
        type,
        title: type === 'boss' ? `Страж ${floor}-го этажа` : meta.title,
        description: meta.description,
        requiresKey: type === 'treasure',
        nextIds: [],
        revealed: r <= 1,
        cleared: r === 0,
        rewardCoins: meta.coins + (floor - 1) * 8,
      };
      currentRow.push(node);
      nodes.push(node);
    }
    rowNodes.push(currentRow);
  }

  // Guarantee forward reachability & non-deadlock connectivity:
  // Every node in row r connects to at least 1 node in row r+1,
  // and every node in row r+1 has at least 1 incoming non-key path!
  for (let r = 0; r < rowsCount - 1; r++) {
    const curr = rowNodes[r];
    const next = rowNodes[r + 1];

    curr.forEach((n, idx) => {
      // Connect to proportional non-treasure node first so player is never trapped by missing a key!
      const nonKeyTargets = next.filter((x) => !x.requiresKey);
      const primary = nonKeyTargets[Math.min(idx, nonKeyTargets.length - 1)] ?? next[0];
      n.nextIds.push(primary.id);

      // Connect extra branch to ensure every node in next row is reachable
      const alt = next[(idx + 1) % next.length];
      if (alt && !n.nextIds.includes(alt.id) && (rng() < 0.65 || alt.requiresKey)) {
        n.nextIds.push(alt.id);
      }
    });

    // Guarantee every node in next row has at least one parent
    next.forEach((target, tIdx) => {
      const hasParent = curr.some((p) => p.nextIds.includes(target.id));
      if (!hasParent) {
        const parent = curr[Math.min(tIdx, curr.length - 1)];
        parent.nextIds.push(target.id);
      }
    });
  }

  return nodes;
}

export function createNewLabyrinthRun(userId: string, seed = Math.floor(Math.random() * 999999) + 1): LabyrinthRun {
  const nodes = generateLabyrinthFloor(seed, 1);
  return {
    id: `lab-${Date.now()}-${seed}`,
    userId,
    seed,
    floor: 1,
    hp: 3,
    maxHp: 3,
    currentNodeId: nodes[0].id,
    nodes,
    relics: [LABYRINTH_RELICS[0]], // start with 1 tactical relic for immediate roguelike feel
    goldRun: 30,
    status: 'active',
    startedAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export function isLabyrinthFloorSolvableWithoutKeys(nodes: LabyrinthNode[]): boolean {
  const start = nodes.find((n) => n.row === 0);
  const boss = nodes.find((n) => n.type === 'boss');
  if (!start || !boss) return false;
  const map = new Map(nodes.map((n) => [n.id, n]));
  const visited = new Set<string>([start.id]);
  const queue = [start];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.id === boss.id) return true;
    for (const nextId of cur.nextIds) {
      const nxt = map.get(nextId);
      if (nxt && !nxt.requiresKey && !visited.has(nxt.id)) {
        visited.add(nxt.id);
        queue.push(nxt);
      }
    }
  }
  return false;
}
