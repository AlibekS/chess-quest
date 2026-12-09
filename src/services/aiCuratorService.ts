import { Chess } from 'chess.js';
import { stockfishClient } from '../workers/stockfishClient';

export interface CuratorAnswer {
  usedGemini: boolean;
  evalLabel: string;
  bestMoveSan: string;
  bestMoveUci: string;
  pvLineSan: string;
  explanation: string;
}

function uciLineToSan(fen: string, uciMoves: string[]): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const u of uciMoves.slice(0, 6)) {
    try {
      const m = chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      if (!m) break;
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

export async function askChessCurator(params: {
  fen: string;
  userQuestion: string;
  lessonContext?: string;
  geminiApiKey?: string;
  weaknesses?: string[];
}): Promise<CuratorAnswer> {
  // 1. Always ground in Stockfish 19 first to prevent hallucinated moves
  const sf = await stockfishClient.evaluatePosition(params.fen, {
    depth: 15,
    movetimeMs: 1200,
    multiPv: 3,
  });

  const topLine = sf.lines[0];
  const bestUci = sf.bestMove || topLine?.pv?.[0] || '';
  const pvSan = topLine ? uciLineToSan(params.fen, topLine.pv) : [];
  const bestMoveSan = pvSan[0] ?? bestUci;

  let evalLabel = '0.00 (Равенство)';
  if (sf.mateInWhite !== undefined) {
    evalLabel = sf.mateInWhite > 0 ? `Мат белым в ${sf.mateInWhite}` : `Мат чёрным в ${Math.abs(sf.mateInWhite)}`;
  } else {
    const pawns = (sf.scoreCpWhite / 100).toFixed(2);
    evalLabel = `${sf.scoreCpWhite > 0 ? '+' : ''}${pawns}`;
  }

  const chess = new Chess(params.fen);
  const sideRu = chess.turn() === 'w' ? 'белых' : 'чёрных';

  // 2. If user provided Gemini API key in Settings, call Gemini 2.5 Flash grounded on Stockfish lines
  if (params.geminiApiKey && params.geminiApiKey.trim().length > 10) {
    try {
      const prompt = [
        'Ты сильный и лаконичный шахматный тренер уровня гроссмейстера (общаешься на русском с игроком ~1550 Chess.com / 1835 Lichess Puzzles).',
        'СТРОГО опирайся только на расчёты Stockfish ниже, НЕ выдумывай несуществующие ходы и маты.',
        `FEN позиции: ${params.fen}`,
        `Очередь хода: ${sideRu}. Оценка Stockfish (с точки зрения белых): ${evalLabel}.`,
        `Лучший ход: ${bestMoveSan} (${bestUci}). Главный вариант: ${pvSan.join(' ')}.`,
        params.lessonContext ? `Контекст урока/режима: ${params.lessonContext}` : '',
        params.weaknesses?.length ? `Слабые места игрока: ${params.weaknesses.join(', ')}` : '',
        `Вопрос ученика: "${params.userQuestion}"`,
        'Ответь в 3–5 ёмких предложениях: объясни главную идею сильнейшего хода, тактическую или позиционную цель и на какую угрозу соперника обратить внимание.',
      ]
        .filter(Boolean)
        .join('\n');

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(params.geminiApiKey.trim())}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
          }),
        }
      );

      if (res.ok) {
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          return {
            usedGemini: true,
            evalLabel,
            bestMoveSan,
            bestMoveUci: bestUci,
            pvLineSan: pvSan.join(' '),
            explanation: text.trim(),
          };
        }
      }
    } catch {
      // Fallback smoothly to Stockfish-driven local explanation
    }
  }

  // 3. Autonomous Stockfish-driven Russian heuristic explanation
  const moveDesc: string[] = [];
  if (bestUci.length >= 4) {
    try {
      const copy = new Chess(params.fen);
      const mv = copy.move({ from: bestUci.slice(0, 2), to: bestUci.slice(2, 4), promotion: bestUci[4] });
      if (mv) {
        if (copy.isCheckmate()) moveDesc.push('Ставит мгновенный мат!');
        else if (copy.inCheck()) moveDesc.push('Даёт форсирующий шах, перехватывая инициативу.');
        if (mv.captured) moveDesc.push(`Забирает материал (взятие на ${mv.to}) и разрушает координацию соперника.`);
        if (['d4', 'd5', 'e4', 'e5', 'c4', 'c5'].includes(mv.to)) {
          moveDesc.push(`Усиливает контроль ключевого центра через поле ${mv.to}.`);
        }
      }
    } catch {
      // ignore
    }
  }

  if (moveDesc.length === 0) {
    moveDesc.push(
      `Улучшает координацию фигур и не оставляет контригры сопернику. Проверьте, какую фигуру здесь можно активизировать или какие поля отнять.`
    );
  }

  const altLine = sf.lines[1] ? uciLineToSan(params.fen, sf.lines[1].pv).slice(0, 3).join(' ') : '';
  const extraHint = altLine ? ` Альтернативный ресурс: ${altLine}.` : '';

  return {
    usedGemini: false,
    evalLabel,
    bestMoveSan,
    bestMoveUci: bestUci,
    pvLineSan: pvSan.join(' '),
    explanation: `По расчёту Stockfish 19 ход ${sideRu} строится вокруг ${bestMoveSan || 'профилактики'} (оценка: ${evalLabel}). ${moveDesc.join(' ')}${extraHint}`,
  };
}
