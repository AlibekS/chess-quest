import { Chess, type Square } from 'chess.js';
import { stockfishClient } from '../workers/stockfishClient';

const PIECE_RU: Record<string, string> = {
  p: 'пешка',
  n: 'конь',
  b: 'слон',
  r: 'ладья',
  q: 'ферзь',
  k: 'король',
};
const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export interface CuratorLine {
  uci: string[];
  san: string[];
  evalLabel: string;
}

export interface HangingPiece {
  side: 'w' | 'b';
  square: string;
  piece: string;
}

/** Engine-verified facts about a position: the only ground truth the curator may use. */
export interface CuratorFacts {
  fen: string;
  sideToMove: 'w' | 'b';
  inCheck: boolean;
  evalLabel: string;
  scoreCpWhite: number;
  mateInWhite?: number;
  bestMoveUci: string;
  bestMoveSan: string;
  lines: CuratorLine[];
  /** What the opponent would play if it were their move (null-move probe) */
  threat?: { uci: string; san: string; evalSwingCp: number; mateIn?: number };
  hanging: HangingPiece[];
  /** Material, White minus Black, in pawns */
  materialBalance: number;
  phase: 'opening' | 'middlegame' | 'endgame';
}

export interface CuratorTurn {
  role: 'user' | 'curator';
  text: string;
}

export type CuratorProvider = 'auto' | 'claude' | 'gemini' | 'local';

export interface CuratorAnswer {
  source: 'claude' | 'gemini' | 'local';
  facts: CuratorFacts;
  explanation: string;
  /** Set when the LLM call failed and the local explanation was used instead */
  warning?: string;
}

type Intent = 'threat' | 'plan' | 'exchange' | 'why' | 'best';

function sideRu(c: 'w' | 'b', gen = true) {
  if (gen) return c === 'w' ? 'белых' : 'чёрных';
  return c === 'w' ? 'белые' : 'чёрные';
}

function uciLineToSan(fen: string, uciMoves: string[], max = 6): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const u of uciMoves.slice(0, max)) {
    try {
      const m = chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
      if (!m) break;
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

function formatEval(scoreCpWhite: number, mateInWhite?: number): string {
  if (mateInWhite !== undefined) {
    return mateInWhite > 0 ? `Мат белым в ${mateInWhite}` : `Мат чёрным в ${Math.abs(mateInWhite)}`;
  }
  const pawns = (scoreCpWhite / 100).toFixed(2);
  const sign = scoreCpWhite > 0 ? '+' : '';
  const abs = Math.abs(scoreCpWhite);
  const who = scoreCpWhite > 0 ? 'белых' : 'чёрных';
  const verdict = abs < 35 ? 'равенство' : abs < 90 ? `небольшой перевес ${who}` : abs < 220 ? `перевес ${who}` : `решающий перевес ${who}`;
  return `${sign}${pawns} (${verdict})`;
}

function lineEvalLabel(scoreCpStm: number, mateStm: number | undefined, stm: 'w' | 'b'): string {
  const cpWhite = stm === 'w' ? scoreCpStm : -scoreCpStm;
  const mateWhite = mateStm !== undefined ? (stm === 'w' ? mateStm : -mateStm) : undefined;
  if (mateWhite !== undefined) return mateWhite > 0 ? `#${mateWhite}` : `#-${Math.abs(mateWhite)}`;
  return `${cpWhite > 0 ? '+' : ''}${(cpWhite / 100).toFixed(2)}`;
}

function findHangingPieces(chess: Chess): HangingPiece[] {
  const out: HangingPiece[] = [];
  const board = chess.board();
  for (const row of board) {
    for (const sq of row) {
      if (!sq || sq.type === 'k') continue;
      const enemy = sq.color === 'w' ? 'b' : 'w';
      const attackers = chess.attackers(sq.square as Square, enemy);
      if (attackers.length === 0) continue;
      const defenders = chess.attackers(sq.square as Square, sq.color);
      const cheapestAttacker = Math.min(
        ...attackers.map((a) => PIECE_VALUE[chess.get(a as Square)?.type ?? 'q'] ?? 9)
      );
      if (defenders.length === 0 || cheapestAttacker < PIECE_VALUE[sq.type]) {
        out.push({ side: sq.color, square: sq.square, piece: sq.type });
      }
    }
  }
  return out;
}

function materialAndPhase(chess: Chess): { balance: number; phase: CuratorFacts['phase'] } {
  let w = 0;
  let b = 0;
  let nonPawn = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const v = PIECE_VALUE[sq.type];
      if (sq.color === 'w') w += v;
      else b += v;
      if (sq.type !== 'p' && sq.type !== 'k') nonPawn += v;
    }
  }
  const fullmove = chess.moveNumber();
  const phase = nonPawn <= 26 ? 'endgame' : fullmove <= 10 ? 'opening' : 'middlegame';
  return { balance: w - b, phase };
}

/** FEN with the other side to move (en passant cleared) for a "what does the opponent threaten" probe */
function nullMoveFen(fen: string): string | null {
  const parts = fen.split(' ');
  if (parts.length < 4) return null;
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  const flipped = parts.join(' ');
  try {
    const c = new Chess(flipped);
    // Illegal if the side that just "passed" would be giving check to a king that is not to move
    if (c.isGameOver()) return null;
    return flipped;
  } catch {
    return null;
  }
}

export async function analyzeForCurator(fen: string): Promise<CuratorFacts> {
  const chess = new Chess(fen);
  const stm = chess.turn();

  const sf = await stockfishClient.evaluatePosition(fen, { depth: 15, movetimeMs: 1200, multiPv: 3 });
  const lines: CuratorLine[] = sf.lines.slice(0, 3).map((l) => ({
    uci: l.pv,
    san: uciLineToSan(fen, l.pv),
    evalLabel: lineEvalLabel(l.scoreCp, l.mateIn, stm),
  }));
  const bestMoveUci = sf.bestMove || sf.lines[0]?.pv?.[0] || '';
  const bestMoveSan = lines[0]?.san[0] ?? uciLineToSan(fen, [bestMoveUci])[0] ?? bestMoveUci;

  let threat: CuratorFacts['threat'];
  if (!chess.inCheck() && !chess.isGameOver()) {
    const probeFen = nullMoveFen(fen);
    if (probeFen) {
      try {
        const probe = await stockfishClient.evaluatePosition(probeFen, { depth: 12, movetimeMs: 500, multiPv: 1 });
        const tUci = probe.bestMove || probe.lines[0]?.pv?.[0];
        if (tUci) {
          const tSan = uciLineToSan(probeFen, [tUci])[0];
          // How much better the opponent's position would be if they could move again (their POV, cp)
          const oppNowCp = stm === 'w' ? -sf.scoreCpWhite : sf.scoreCpWhite;
          const oppAfterCp = stm === 'w' ? -probe.scoreCpWhite : probe.scoreCpWhite;
          const oppMate = probe.mateInWhite !== undefined ? (stm === 'w' ? -probe.mateInWhite : probe.mateInWhite) : undefined;
          if (tSan) {
            threat = {
              uci: tUci,
              san: tSan,
              evalSwingCp: oppAfterCp - oppNowCp,
              mateIn: oppMate !== undefined && oppMate > 0 ? oppMate : undefined,
            };
          }
        }
      } catch {
        // threat probe is best-effort
      }
    }
  }

  const { balance, phase } = materialAndPhase(chess);
  return {
    fen,
    sideToMove: stm,
    inCheck: chess.inCheck(),
    evalLabel: formatEval(sf.scoreCpWhite, sf.mateInWhite),
    scoreCpWhite: sf.scoreCpWhite,
    mateInWhite: sf.mateInWhite,
    bestMoveUci,
    bestMoveSan,
    lines,
    threat,
    hanging: findHangingPieces(chess),
    materialBalance: balance,
    phase,
  };
}

function detectIntent(q: string): Intent {
  const s = q.toLowerCase();
  if (/угроз|опасн|что хочет|соперник.*(хочет|грозит|задум)|грозит|защит/.test(s)) return 'threat';
  if (/размен|эндшпил|упрощ/.test(s)) return 'exchange';
  if (/почему|нельзя|можно ли|зачем|ошиб|плох/.test(s)) return 'why';
  if (/план|стратег|пассив|идея|что делать|куда/.test(s)) return 'plan';
  return 'best';
}

function describeMove(fen: string, uci: string): string[] {
  const out: string[] = [];
  if (uci.length < 4) return out;
  try {
    const copy = new Chess(fen);
    const mv = copy.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
    if (!mv) return out;
    if (copy.isCheckmate()) out.push('Это сразу мат!');
    else if (copy.inCheck()) out.push('Ход с шахом — соперник обязан отвечать, инициатива остаётся у тебя.');
    if (mv.captured) out.push(`Забирает ${PIECE_RU[mv.captured]} на ${mv.to}.`);
    if (mv.promotion) out.push(`Пешка превращается в ${PIECE_RU[mv.promotion]}.`);
    if (mv.flags.includes('k') || mv.flags.includes('q')) out.push('Рокировка: король в безопасности, ладья включается в игру.');
    if (['d4', 'd5', 'e4', 'e5'].includes(mv.to) && mv.piece === 'p') out.push(`Пешка занимает центр (${mv.to}).`);
    // Double attack after the move
    const attacked = copy
      .board()
      .flat()
      .filter((p) => p && p.color !== mv.color && p.type !== 'p' && copy.attackers(p.square as Square, mv.color).includes(mv.to as Square));
    if (attacked.length >= 2) {
      out.push(`Двойной удар: ${PIECE_RU[mv.piece]} на ${mv.to} атакует ${attacked.map((p) => `${PIECE_RU[p!.type]} ${p!.square}`).join(' и ')}.`);
    }
  } catch {
    // ignore
  }
  return out;
}

function localExplanation(facts: CuratorFacts, question: string): string {
  const intent = detectIntent(question);
  const side = sideRu(facts.sideToMove);
  const best = facts.bestMoveSan || '—';
  const mainLine = facts.lines[0]?.san.join(' ') ?? '';
  const alt = facts.lines[1]?.san.slice(0, 3).join(' ');
  const ownHanging = facts.hanging.filter((h) => h.side === facts.sideToMove);
  const enemyHanging = facts.hanging.filter((h) => h.side !== facts.sideToMove);
  const parts: string[] = [];

  const threatText = () => {
    if (facts.inCheck) return `Сейчас шах — сначала нужно защитить короля. Лучшая защита по движку: ${best}.`;
    if (!facts.threat) return 'Явной угрозы соперника движок не видит — можно спокойно улучшать позицию.';
    const swing = facts.threat.evalSwingCp;
    if (facts.threat.mateIn) {
      return `Соперник угрожает матом${facts.threat.mateIn > 1 ? ` в ${facts.threat.mateIn} хода` : ''}: ${facts.threat.san}! Защита по движку: ${best}.`;
    }
    if (swing < 60) return `Серьёзной угрозы нет: даже если бы соперник ходил ещё раз, его лучший ход ${facts.threat.san} почти ничего не меняет.`;
    return `Главная угроза соперника — ${facts.threat.san} (если её проигнорировать, оценка сместится примерно на ${(swing / 100).toFixed(1)} пешки в его пользу). Ход ${best} решает эту проблему.`;
  };

  switch (intent) {
    case 'threat':
      parts.push(threatText());
      if (ownHanging.length) {
        parts.push(`Под боем без достаточной защиты: ${ownHanging.map((h) => `${PIECE_RU[h.piece]} ${h.square}`).join(', ')}.`);
      }
      break;
    case 'exchange': {
      const bal = facts.sideToMove === 'w' ? facts.materialBalance : -facts.materialBalance;
      parts.push(
        bal > 0
          ? `У ${side} лишний материал (+${bal}). Размены, особенно фигур, выгодны тебе: в простом эндшпиле перевес реализовать легче. Пешки же лучше сохранять.`
          : bal < 0
            ? `У ${side} меньше материала (${bal}). Размены фигур тебе невыгодны — ищи активность, контригру и размены пешек, чтобы приблизить ничью.`
            : 'Материал равный: меняй фигуры, только если после размена у тебя остаётся лучшая структура или более активный король.'
      );
      parts.push(`По движку лучший ход сейчас ${best}.`);
      break;
    }
    case 'plan':
      parts.push(`Главная идея для ${side}: ${best}.`);
      parts.push(...describeMove(facts.fen, facts.bestMoveUci));
      if (facts.phase === 'endgame') parts.push('Это эндшпиль: активизируй короля и создавай проходные пешки.');
      else if (facts.phase === 'opening') parts.push('Дебют: заверши развитие, рокируй и бори за центр, прежде чем атаковать.');
      else parts.push('Ищи худшую фигуру и улучшай её; атакуй там, где у тебя перевес в силах.');
      parts.push(threatText());
      break;
    case 'why':
      parts.push(`Движок считает сильнейшим ${best} с оценкой ${facts.lines[0]?.evalLabel ?? facts.evalLabel}.`);
      parts.push(...describeMove(facts.fen, facts.bestMoveUci));
      if (facts.threat && facts.threat.evalSwingCp >= 60) parts.push(`Учти угрозу соперника ${facts.threat.san}.`);
      if (alt) parts.push(`Если нужен другой ход — неплохая альтернатива: ${alt} (${facts.lines[1]?.evalLabel}).`);
      parts.push('Чтобы проверить свой ход, сыграй его на доске и спроси ещё раз — я оценю новую позицию.');
      break;
    default:
      parts.push(`Лучший ход для ${side}: ${best} (оценка ${facts.evalLabel}).`);
      parts.push(...describeMove(facts.fen, facts.bestMoveUci));
      if (enemyHanging.length) {
        parts.push(`У соперника плохо защищены: ${enemyHanging.map((h) => `${PIECE_RU[h.piece]} ${h.square}`).join(', ')}.`);
      }
      parts.push(threatText());
  }
  if (mainLine) parts.push(`Главный вариант: ${mainLine}.`);
  return parts.join(' ');
}

function factsForPrompt(facts: CuratorFacts): string {
  const lines = facts.lines
    .map((l, i) => `${i + 1}) ${l.san.join(' ')} [${l.evalLabel}]`)
    .join('\n');
  const hanging = facts.hanging.length
    ? facts.hanging.map((h) => `${sideRu(h.side, false)}: ${PIECE_RU[h.piece]} ${h.square}`).join('; ')
    : 'нет';
  return [
    `FEN: ${facts.fen}`,
    `Ход ${sideRu(facts.sideToMove)}${facts.inCheck ? ' (шах!)' : ''}. Фаза: ${facts.phase}.`,
    `Оценка Stockfish (с точки зрения белых): ${facts.evalLabel}.`,
    `Материал (белые минус чёрные): ${facts.materialBalance > 0 ? '+' : ''}${facts.materialBalance}.`,
    `Лучшие варианты Stockfish:\n${lines || 'нет данных'}`,
    facts.threat
      ? `Угроза соперника (если бы он ходил сейчас): ${facts.threat.san}${
          facts.threat.mateIn ? ` — мат в ${facts.threat.mateIn}` : `, сдвиг оценки ${(facts.threat.evalSwingCp / 100).toFixed(1)} пешки`
        }.`
      : 'Угрозы соперника: не обнаружено.',
    `Незащищённые / атакованные более дешёвой фигурой: ${hanging}.`,
  ].join('\n');
}

interface LlmParams {
  facts: CuratorFacts;
  question: string;
  history: CuratorTurn[];
  lessonContext?: string;
  weaknesses?: string[];
  playerRating?: number;
}

function buildSystemPrompt(params: LlmParams): string {
  return [
    'Ты — сильный и доброжелательный шахматный тренер. Отвечай по-русски.',
    params.playerRating ? `Ученик играет примерно на ${params.playerRating} (шкала Chess.com).` : '',
    'Опирайся только на факты Stockfish ниже: не придумывай ходы, варианты, маты и оценки, которых там нет. Если факта для ответа не хватает, так и скажи.',
    'Ходы записывай в алгебраической нотации (SAN), как в фактах.',
    'Отвечай на конкретный вопрос ученика в 3–6 ёмких предложениях обычным текстом без markdown: главная идея, почему она работает, на что обратить внимание. Без вступлений.',
    '',
    'ФАКТЫ О ПОЗИЦИИ:',
    factsForPrompt(params.facts),
    params.lessonContext ? `Контекст: ${params.lessonContext}` : '',
    params.weaknesses?.length ? `Слабые места ученика: ${params.weaknesses.join(', ')}` : '',
  ]
    .filter((x) => x !== '')
    .join('\n');
}

const CLAUDE_MODEL = 'claude-opus-5-5';

async function askClaude(params: LlmParams & { apiKey: string; onDelta?: (textSoFar: string) => void }): Promise<string> {
  // Loaded lazily so the SDK is only downloaded by people who use Claude
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  // Personal, local-only app: the user's own key is kept in their browser and sent straight to the API
  const client = new Anthropic({ apiKey: params.apiKey.trim(), dangerouslyAllowBrowser: true, maxRetries: 2 });

  const messages = [
    ...params.history.slice(-8).map((t) => ({
      role: t.role === 'user' ? ('user' as const) : ('assistant' as const),
      content: t.text,
    })),
    { role: 'user' as const, content: params.question },
  ];
  // The conversation must start with a user turn
  while (messages.length && messages[0].role !== 'user') messages.shift();

  try {
    const stream = client.beta.messages.stream({
      model: CLAUDE_MODEL,
      max_tokens: 16000,
      output_config: { effort: 'medium' },
      // If a safety classifier declines, the API retries on a suitable fallback model in the same call
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: buildSystemPrompt(params),
      messages,
    });
    if (params.onDelta) stream.on('text', (_delta, snapshot) => params.onDelta?.(snapshot));
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') {
      throw new Error('Claude отказался отвечать на этот вопрос.');
    }
    const text = msg.content
      .map((b) => (b.type === 'text' ? b.text : ''))
      .join('')
      .trim();
    if (!text) throw new Error('Claude вернул пустой ответ.');
    return text;
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error('Claude отклонил ключ API — проверь его в Настройках.');
    if (err instanceof Anthropic.PermissionDeniedError) throw new Error('У ключа Claude нет доступа к этой модели.');
    if (err instanceof Anthropic.RateLimitError) throw new Error('Превышен лимит запросов Claude — попробуй через минуту.');
    if (err instanceof Anthropic.APIConnectionError) throw new Error('Нет связи с API Claude.');
    if (err instanceof Anthropic.APIError) throw new Error(`Claude недоступен (HTTP ${err.status ?? '—'}).`);
    throw err;
  }
}

async function askGemini(params: {
  apiKey: string;
  facts: CuratorFacts;
  question: string;
  history: CuratorTurn[];
  lessonContext?: string;
  weaknesses?: string[];
  playerRating?: number;
}): Promise<string> {
  const system = buildSystemPrompt(params);

  const contents = [
    ...params.history.slice(-8).map((t) => ({
      role: t.role === 'user' ? 'user' : 'model',
      parts: [{ text: t.text }],
    })),
    { role: 'user', parts: [{ text: params.question }] },
  ];

  const call = (model: string) =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Key in a header rather than the URL so it does not end up in logs/history
        'x-goog-api-key': params.apiKey.trim(),
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { temperature: 0.4, maxOutputTokens: 4096 },
      }),
    });
  // The "latest" alias follows Google's current Flash model; pinned model as a fallback
  let res = await call('gemini-flash-latest');
  if (res.status === 404) res = await call('gemini-2.5-flash');
  if (!res.ok) {
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new Error('Gemini отклонил ключ API — проверь его в Настройках.');
    }
    if (res.status === 429) throw new Error('Превышен лимит запросов Gemini — попробуй через минуту.');
    throw new Error(`Gemini недоступен (HTTP ${res.status}).`);
  }
  const data = await res.json();
  const text: string | undefined = data?.candidates?.[0]?.content?.parts
    ?.map((p: { text?: string }) => p.text ?? '')
    .join('')
    .trim();
  if (!text) throw new Error('Gemini вернул пустой ответ.');
  return text;
}

const hasKey = (k?: string) => Boolean(k && k.trim().length > 10);

/** Which engine explains the position: an explicit choice if its key is set, otherwise Claude > Gemini > local. */
export function resolveCuratorProvider(
  preferred: CuratorProvider | undefined,
  anthropicApiKey?: string,
  geminiApiKey?: string
): 'claude' | 'gemini' | 'local' {
  if (preferred === 'local') return 'local';
  if (preferred === 'claude' && hasKey(anthropicApiKey)) return 'claude';
  if (preferred === 'gemini' && hasKey(geminiApiKey)) return 'gemini';
  if (hasKey(anthropicApiKey)) return 'claude';
  if (hasKey(geminiApiKey)) return 'gemini';
  return 'local';
}

export async function askChessCurator(params: {
  fen: string;
  userQuestion: string;
  lessonContext?: string;
  geminiApiKey?: string;
  anthropicApiKey?: string;
  provider?: CuratorProvider;
  /** Streaming callback (Claude): receives the answer text accumulated so far */
  onDelta?: (textSoFar: string) => void;
  weaknesses?: string[];
  playerRating?: number;
  history?: CuratorTurn[];
  /** Re-use the analysis of the same position for follow-up questions */
  facts?: CuratorFacts;
  /** Called as soon as the engine analysis is ready (before the LLM answers) */
  onFacts?: (facts: CuratorFacts) => void;
}): Promise<CuratorAnswer> {
  // 1. Always ground in Stockfish first to prevent hallucinated moves
  const facts = params.facts && params.facts.fen === params.fen ? params.facts : await analyzeForCurator(params.fen);
  params.onFacts?.(facts);

  // 2. Optional LLM explanation grounded on the engine facts
  let warning: string | undefined;
  const llm: LlmParams = {
    facts,
    question: params.userQuestion,
    history: params.history ?? [],
    lessonContext: params.lessonContext,
    weaknesses: params.weaknesses,
    playerRating: params.playerRating,
  };
  const provider = resolveCuratorProvider(params.provider, params.anthropicApiKey, params.geminiApiKey);
  if (provider === 'claude') {
    try {
      const text = await askClaude({ ...llm, apiKey: params.anthropicApiKey!, onDelta: params.onDelta });
      return { source: 'claude', facts, explanation: text };
    } catch (err) {
      warning = err instanceof Error ? err.message : 'Claude недоступен.';
    }
  } else if (provider === 'gemini') {
    try {
      const text = await askGemini({ ...llm, apiKey: params.geminiApiKey! });
      return { source: 'gemini', facts, explanation: text };
    } catch (err) {
      warning = err instanceof Error ? err.message : 'Gemini недоступен.';
    }
  }

  // 3. Local Stockfish-driven explanation tailored to the question
  return { source: 'local', facts, explanation: localExplanation(facts, params.userQuestion), warning };
}
