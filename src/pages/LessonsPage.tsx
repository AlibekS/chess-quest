import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { judgeBoardMove } from '../modules/puzzles/puzzleJudge';
import { tryApplyUci } from '../workers/stockfishClient';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Compass,
  FastForward,
  Grid,
  Map as MapIcon,
  Plus,
  Sparkles,
  Target,
  Video,
} from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import type { Lesson, LessonProgress, Puzzle, StepDefinition, StepExamProgress } from '../types/models';
import { VoTVideoPlayer } from '../components/lessons/VoTVideoPlayer';
import { InteractiveLessonBoard } from '../components/lessons/InteractiveLessonBoard';
import { ChessBoard2D } from '../components/board/ChessBoard2D';
import { puzzleRepo } from '../modules/puzzles/PuzzleRepository';
import { audioVfx } from '../services/audioVfxService';
import { contentCache } from '../services/contentCache';

export const LessonsPage: React.FC = () => {
  const {
    profile,
    updateSettings,
    updateProfilePatch,
    grantRewards,
    pushToast,
    incrementAchievementProgress,
    unlockAchievement,
    updateQuestProgress,
    openCurator,
  } = useAppStore();

  const cachedLessons = contentCache.getLessonsSync();
  const [steps, setSteps] = useState<StepDefinition[]>(cachedLessons?.steps ?? []);
  const [lessons, setLessons] = useState<Lesson[]>(cachedLessons?.lessons ?? []);
  const [viewMode, setViewMode] = useState<'map' | 'grid'>('grid');
  const [langFilter, setLangFilter] = useState<'all' | 'ru' | 'en'>('all');
  const [selectedStepId, setSelectedStepId] = useState<string>('step-6');
  const [activeLesson, setActiveLesson] = useState<Lesson | null>(null);
  const [lessonTab, setLessonTab] = useState<'video' | 'interactive' | 'quiz' | 'practice'>('video');

  // Quiz state inside lesson
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);

  // Practice puzzle inside lesson
  const [practicePuzzle, setPracticePuzzle] = useState<Puzzle | null>(null);
  const [practiceFen, setPracticeFen] = useState('');
  const [practiceCursor, setPracticeCursor] = useState(1);
  const [practiceSolvedCount, setPracticeSolvedCount] = useState(0);
  const practiceChessRef = useRef(new Chess());

  // Skip-Step Exam state
  const [examStep, setExamStep] = useState<StepDefinition | null>(null);
  const [examPuzzles, setExamPuzzles] = useState<Puzzle[]>([]);
  const [examIdx, setExamIdx] = useState(0);
  const [examCorrect, setExamCorrect] = useState(0);
  const [examFen, setExamFen] = useState('');
  const [examLocked, setExamLocked] = useState(false);
  const [examCursor, setExamCursor] = useState(1);
  const examChessRef = useRef(new Chess());

  // Admin custom lesson modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newYtUrl, setNewYtUrl] = useState('');
  const [newLessonTitle, setNewLessonTitle] = useState('');
  const [newLessonLang, setNewLessonLang] = useState<'ru' | 'en'>('ru');

  const customLessons = useLiveQuery(() => db.customLessons.toArray(), []);
  const lessonProgList = useLiveQuery(
    () => (profile ? db.lessonProgress.where('userId').equals(profile.id).toArray() : []),
    [profile?.id]
  );
  const stepExams = useLiveQuery(
    () => (profile ? db.stepExams.where('userId').equals(profile.id).toArray() : []),
    [profile?.id]
  );
  const latestDiag = useLiveQuery(
    () => (profile ? db.diagnostics.where('userId').equals(profile.id).reverse().first() : undefined),
    [profile?.id]
  );

  useEffect(() => {
    if (steps.length > 0 && lessons.length > 0) return;
    contentCache
      .getLessonsCatalog()
      .then((data) => {
        setSteps(data.steps ?? []);
        setLessons(data.lessons ?? []);
      })
      .catch(() => {});
  }, [steps.length, lessons.length]);

  useEffect(() => {
    if (latestDiag?.recommendedStepOrder) {
      setSelectedStepId(`step-${latestDiag.recommendedStepOrder}`);
    }
  }, [latestDiag?.recommendedStepOrder]);

  const allLessons = useMemo(() => [...lessons, ...(customLessons ?? [])], [lessons, customLessons]);
  const progMap = useMemo(() => new Map((lessonProgList ?? []).map((p) => [p.lessonId, p])), [lessonProgList]);
  const examMap = useMemo(() => new Map((stepExams ?? []).map((e) => [e.stepId, e])), [stepExams]);

  const recommendedOrder = latestDiag?.recommendedStepOrder ?? 6;
  const skippedOrders = new Set(latestDiag?.skippedStepOrders ?? [1, 2, 3, 4]);

  const openPracticePuzzle = async (themes: string[], levelRange: [number, number]) => {
    const midChessCom = Math.round((levelRange[0] + levelRange[1]) / 2);
    const lichessTarget = Math.max(1150, midChessCom + (profile?.settings.lichessOffset ?? 290));
    const p = await puzzleRepo.getNextPuzzle({ targetLichessRating: lichessTarget, themes });
    const c = new Chess(p.fen);
    if (p.moves[0]) {
      c.move({ from: p.moves[0].slice(0, 2), to: p.moves[0].slice(2, 4), promotion: p.moves[0][4] });
    }
    practiceChessRef.current = c;
    setPracticePuzzle(p);
    setPracticeFen(c.fen());
    setPracticeCursor(1);
  };

  const openLesson = (les: Lesson) => {
    setActiveLesson(les);
    setLessonTab('video');
    setQuizAnswers({});
    setQuizSubmitted(false);
    setPracticeSolvedCount(progMap.get(les.id)?.practiceSolved ?? 0);
    openPracticePuzzle(les.themes, les.levelRange);
  };

  const upsertLessonProgress = async (les: Lesson, patch: Partial<LessonProgress>) => {
    if (!profile) return;
    const key = `${profile.id}:${les.id}`;
    const prev = progMap.get(les.id) ?? {
      id: key,
      userId: profile.id,
      lessonId: les.id,
      stepId: les.stepId,
      status: 'in_progress' as const,
      watchedConfirmed: false,
      interactiveCompleted: false,
      quizScore: 0,
      practiceSolved: 0,
      lastVideoSec: 0,
      updatedAt: Date.now(),
    };
    const next: LessonProgress = { ...prev, ...patch, updatedAt: Date.now() };
    await db.lessonProgress.put(next);
  };

  const handleCompleteLesson = async (les: Lesson) => {
    if (!profile) return;
    const alreadyDone = progMap.get(les.id)?.status === 'completed';
    await upsertLessonProgress(les, {
      status: 'completed',
      watchedConfirmed: true,
      completedAt: Date.now(),
    });
    if (!alreadyDone) {
      await grantRewards({ coins: 22, xp: 60, reason: `Урок пройден: ${les.title}`, sourceRef: les.id });
      await updateProfilePatch({ labyrinthKeys: profile.labyrinthKeys + 1 });
      await updateQuestProgress('lessons_done', 1);
      await incrementAchievementProgress('ach-les-1', 1);
      await incrementAchievementProgress('ach-les-10', 1);
      await incrementAchievementProgress('ach-les-25', 1);
      if (les.stepOrder === 6) await unlockAchievement('ach-step-6');
      if (les.stepOrder === 10) await unlockAchievement('ach-step-10');
      if (les.stepOrder === 12) await unlockAchievement('ach-step-12');
      pushToast({
        title: 'Урок засчитан!',
        subtitle: '+22 Знаний и +1 Ключ от сокровищницы Лабиринта',
        kind: 'reward',
      });
    }
  };

  const handleSubmitQuiz = async () => {
    if (!activeLesson || !profile) return;
    const total = activeLesson.quiz.length;
    const correct = activeLesson.quiz.filter((q, idx) => quizAnswers[idx] === q.correctIndex).length;
    const pct = Math.round((correct / Math.max(1, total)) * 100);
    setQuizSubmitted(true);
    await upsertLessonProgress(activeLesson, { quizScore: Math.max(progMap.get(activeLesson.id)?.quizScore ?? 0, pct) });
    if (pct === 100) {
      await grantRewards({ coins: 10, xp: 30, reason: `Квиз без ошибок: ${activeLesson.title}` });
      await incrementAchievementProgress('ach-quiz-perfect', 1);
    }
  };

  const handlePracticeMove = async (from: string, to: string, promo?: 'q' | 'r' | 'b' | 'n') => {
    if (!practicePuzzle || !activeLesson) return false;
    const expected = practicePuzzle.moves[practiceCursor];
    if (!expected) return false;
    const judged = await judgeBoardMove(practiceChessRef.current, from, to, promo, expected);
    if (!judged || practiceChessRef.current.fen() !== judged.fenBefore) return false;
    if (judged.verdict !== 'wrong') {
      if (!tryApplyUci(practiceChessRef.current, judged.uci)) return false;
      setPracticeFen(practiceChessRef.current.fen());
      audioVfx.playMove(profile?.settings.soundPack ?? 'lichess-sfx', profile?.settings.soundVolume ?? 0.7);
      const nextIdx = practiceCursor + 1;
      if (nextIdx >= practicePuzzle.moves.length || judged.verdict !== 'correct') {
        const nextCnt = practiceSolvedCount + 1;
        setPracticeSolvedCount(nextCnt);
        upsertLessonProgress(activeLesson, { practiceSolved: nextCnt });
        grantRewards({ coins: 4, xp: 15, reason: `Практика урока: ${activeLesson.title}` });
        setTimeout(() => openPracticePuzzle(activeLesson.themes, activeLesson.levelRange), 360);
      } else {
        setPracticeCursor(nextIdx + 1);
        setTimeout(() => {
          const rep = practicePuzzle.moves[nextIdx];
          if (!rep) return;
          practiceChessRef.current.move({ from: rep.slice(0, 2), to: rep.slice(2, 4), promotion: rep[4] });
          setPracticeFen(practiceChessRef.current.fen());
        }, 250);
      }
      return true;
    }
    audioVfx.playError(profile?.settings.soundPack ?? 'lichess-sfx', profile?.settings.soundVolume ?? 0.7);
    return false;
  };

  // Skip-Step Exam Logic
  const startStepExam = async (st: StepDefinition) => {
    const list: Puzzle[] = [];
    const midRating = Math.round((st.levelRange[0] + st.levelRange[1]) / 2) + (profile?.settings.lichessOffset ?? 290);
    for (let i = 0; i < 6; i++) {
      const p = await puzzleRepo.getNextPuzzle({
        targetLichessRating: midRating + (i - 2) * 40,
        themes: st.examThemeFilter,
        excludeIds: new Set(list.map((x) => x.id)),
      });
      list.push(p);
    }
    setExamStep(st);
    setExamPuzzles(list);
    setExamIdx(0);
    setExamCorrect(0);
    const first = list[0];
    const c = new Chess(first.fen);
    if (first.moves[0]) {
      c.move({ from: first.moves[0].slice(0, 2), to: first.moves[0].slice(2, 4), promotion: first.moves[0][4] });
    }
    examChessRef.current = c;
    setExamFen(c.fen());
    setExamCursor(1);
  };

  const advanceExam = async (wasSolved: boolean) => {
    const nextCorrect = examCorrect + (wasSolved ? 1 : 0);
    const nextIdx = examIdx + 1;
    if (nextIdx >= examPuzzles.length) {
      const pct = Math.round((nextCorrect / examPuzzles.length) * 100);
      const passed = pct >= 80;
      if (examStep && profile) {
        const rec: StepExamProgress = {
          id: `${profile.id}:${examStep.id}`,
          userId: profile.id,
          stepId: examStep.id,
          passed,
          skippedByDiagnostic: false,
          bestScorePct: pct,
          completedAt: passed ? Date.now() : undefined,
        };
        await db.stepExams.put(rec);
        if (passed) {
          await grantRewards({ coins: 200, xp: 240, reason: `Экзамен на пропуск: ${examStep.title}` });
          await incrementAchievementProgress('ach-exam-1', 1);
          await incrementAchievementProgress('ach-exam-3', 1);
          pushToast({
            title: `Экзамен сдан (${pct}%)!`,
            subtitle: `Ступень «${examStep.title}» засчитана экстерном! +200 Знаний`,
            kind: 'achievement',
          });
        } else {
          pushToast({
            title: `Экзамен: ${pct}% (нужно 80%)`,
            subtitle: 'Можно пересдать в любой момент без ограничений.',
            kind: 'info',
          });
        }
      }
      setExamStep(null);
      return;
    }

    setExamCorrect(nextCorrect);
    setExamIdx(nextIdx);
    const p = examPuzzles[nextIdx];
    const c = new Chess(p.fen);
    if (p.moves[0]) c.move({ from: p.moves[0].slice(0, 2), to: p.moves[0].slice(2, 4), promotion: p.moves[0][4] });
    examChessRef.current = c;
    setExamFen(c.fen());
    setExamCursor(1);
  };

  const handleExamMove = async (from: string, to: string, promo?: 'q' | 'r' | 'b' | 'n') => {
    const p = examPuzzles[examIdx];
    if (!p || examLocked) return false;
    const expected = p.moves[examCursor];
    const judged = await judgeBoardMove(examChessRef.current, from, to, promo, expected);
    if (!judged || examChessRef.current.fen() !== judged.fenBefore) return false;
    if (judged.verdict !== 'wrong') {
      if (!tryApplyUci(examChessRef.current, judged.uci)) return false;
      setExamFen(examChessRef.current.fen());
      const next = examCursor + 1;
      if (next >= p.moves.length || judged.verdict !== 'correct') {
        audioVfx.playSuccess(profile?.settings.soundPack ?? 'lichess-sfx', profile?.settings.soundVolume ?? 0.7);
        setExamLocked(true);
        setTimeout(() => {
          setExamLocked(false);
          advanceExam(true);
        }, 320);
      } else {
        setExamCursor(next + 1);
        setTimeout(() => {
          const rep = p.moves[next];
          if (rep) {
            examChessRef.current.move({ from: rep.slice(0, 2), to: rep.slice(2, 4), promotion: rep[4] });
            setExamFen(examChessRef.current.fen());
          }
        }, 230);
      }
      return true;
    }
    audioVfx.playError(profile?.settings.soundPack ?? 'lichess-sfx', profile?.settings.soundVolume ?? 0.7);
    setExamLocked(true);
    setTimeout(() => {
      setExamLocked(false);
      advanceExam(false);
    }, 320);
    return false;
  };

  const handleAddCustomVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    const match = newYtUrl.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/);
    const vid = match?.[1];
    if (!vid) {
      pushToast({ title: 'Неверная ссылка YouTube', kind: 'error' });
      return;
    }
    let resolvedTitle = newLessonTitle.trim();
    let resolvedChannel = 'Личный каталог';
    try {
      const r = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${vid}&format=json`);
      if (r.ok) {
        const d = await r.json();
        if (!resolvedTitle) resolvedTitle = d.title;
        if (d.author_name) resolvedChannel = d.author_name;
      }
    } catch {
      // offline fallback
    }
    const st = steps.find((s) => s.id === selectedStepId) ?? steps[0];
    const custom: Lesson = {
      id: `custom-${vid}-${Date.now()}`,
      stepId: st.id,
      stepOrder: st.order,
      order: 99,
      title: resolvedTitle || `Мой урок (${vid})`,
      summary: 'Пользовательский видеоурок из личной библиотеки.',
      levelRange: st.levelRange,
      themes: st.themes,
      practiceTargetCount: 5,
      video: {
        source: 'youtube',
        id: vid,
        language: newLessonLang,
        durationMin: 15,
        channel: resolvedChannel,
        license: 'YouTube Embed',
        chapters: [{ timeSec: 0, label: 'Начало' }],
      },
      interactiveScene: {
        title: st.title,
        steps: lessons.find((l) => l.stepId === st.id)?.interactiveScene.steps ?? [],
      },
      quiz: lessons.find((l) => l.stepId === st.id)?.quiz ?? [],
      isCustom: true,
    };
    await db.customLessons.put(custom);
    await unlockAchievement('ach-custom-les');
    setAddModalOpen(false);
    setNewYtUrl('');
    setNewLessonTitle('');
    pushToast({ title: 'Урок добавлен в ступень!', kind: 'reward' });
  };

  if (!profile) return null;

  // Exam Overlay
  if (examStep && examPuzzles.length > 0) {
    const p = examPuzzles[examIdx];
    // Solver = side NOT to move in the stored puzzle FEN (moves[0] is the opponent's setup move)
    const turn: 'w' | 'b' = p ? (p.fen.split(' ')[1] === 'b' ? 'w' : 'b') : examFen.split(' ')[1] === 'b' ? 'b' : 'w';
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="cq-section-head">
          <div>
            <span className="cq-badge cq-badge-gold">Экзамен на пропуск (Порог 80%)</span>
            <h2 className="cq-title-md" style={{ marginTop: 6 }}>
              Ступень {examStep.order}: {examStep.title} · Задание {examIdx + 1}/{examPuzzles.length}
            </h2>
          </div>
          <button type="button" className="cq-btn cq-btn-sm" onClick={() => setExamStep(null)}>
            Выйти из экзамена
          </button>
        </div>

        <div className="cq-board-workspace">
          <ChessBoard2D
            fen={examFen}
            orientation={turn}
            movableColor={turn}
            interactive={!examLocked}
            pieceSet={profile.settings.pieceSet}
            onMoveAttempt={handleExamMove}
          />
          <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 800 }}>Текущий счёт: {examCorrect} / {examIdx}</div>
            <p className="cq-muted">
              Реши без подсказок. Если наберёшь 80%+ ({Math.ceil(examPuzzles.length * 0.8)} из {examPuzzles.length}),
              вся ступень мгновенно зачтётся с наградой +200 Знаний!
            </p>
            <div className="cq-progress-track">
              <div className="cq-progress-fill" style={{ width: `${((examIdx + 1) / examPuzzles.length) * 100}%` }} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Active Lesson View
  if (activeLesson) {
    const progress = progMap.get(activeLesson.id);
    const isCompleted = progress?.status === 'completed';

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="cq-section-head">
          <div>
            <button type="button" className="cq-btn cq-btn-sm" onClick={() => setActiveLesson(null)}>
              ← Все ступени
            </button>
            <h2 className="cq-title-md" style={{ marginTop: 8 }}>{activeLesson.title}</h2>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              <span className="cq-badge">Ступень {activeLesson.stepOrder}</span>
              <span className="cq-badge cq-badge-accent">{activeLesson.video.language.toUpperCase()}</span>
              <span className="cq-badge">{activeLesson.video.channel}</span>
            </div>
          </div>

          <button
            type="button"
            className={`cq-btn ${isCompleted ? '' : 'cq-btn-primary'}`}
            onClick={() => handleCompleteLesson(activeLesson)}
          >
            <CheckCircle2 size={16} />
            {isCompleted ? 'Урок уже засчитан ✓' : 'Урок пройден (+22 Знания + Ключ)'}
          </button>
        </div>

        <div className="cq-tabs">
          <button type="button" className={`cq-tab ${lessonTab === 'video' ? 'active' : ''}`} onClick={() => setLessonTab('video')}>
            <Video size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Видео (VoT)
          </button>
          <button type="button" className={`cq-tab ${lessonTab === 'interactive' ? 'active' : ''}`} onClick={() => setLessonTab('interactive')}>
            <Compass size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Доска (RU · iPhone)
          </button>
          <button type="button" className={`cq-tab ${lessonTab === 'quiz' ? 'active' : ''}`} onClick={() => setLessonTab('quiz')}>
            <Award size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Мини-квиз
          </button>
          <button type="button" className={`cq-tab ${lessonTab === 'practice' ? 'active' : ''}`} onClick={() => setLessonTab('practice')}>
            <Target size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Практика ({practiceSolvedCount}/5)
          </button>
        </div>

        {lessonTab === 'video' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <VoTVideoPlayer
              video={activeLesson.video}
              mode={profile.settings.playerMode}
              onModeChange={(m) => updateSettings({ playerMode: m })}
              onOpenedExternal={() => upsertLessonProgress(activeLesson, { status: 'in_progress' })}
            />
            <div className="cq-card">
              <h4 className="cq-title-md" style={{ marginBottom: 6 }}>Конспект: что, как и почему</h4>
              <p className="cq-muted">{activeLesson.summary}</p>
            </div>
          </div>
        )}

        {lessonTab === 'interactive' && (
          <InteractiveLessonBoard
            title={activeLesson.interactiveScene.title}
            steps={activeLesson.interactiveScene.steps}
            onComplete={() => upsertLessonProgress(activeLesson, { interactiveCompleted: true })}
          />
        )}

        {lessonTab === 'quiz' && (
          <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h3 className="cq-title-md">Проверка понимания ({activeLesson.quiz.length} вопроса)</h3>
            {activeLesson.quiz.map((q, qIdx) => (
              <div key={qIdx} className="cq-card" style={{ background: 'var(--bg-surface-2)' }}>
                <div style={{ fontWeight: 700, marginBottom: 8 }}>{qIdx + 1}. {q.question}</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {q.options.map((opt, oIdx) => {
                    const chosen = quizAnswers[qIdx] === oIdx;
                    const isRight = q.correctIndex === oIdx;
                    let borderColor = chosen ? 'var(--accent-primary)' : 'var(--border-subtle)';
                    if (quizSubmitted && isRight) borderColor = 'var(--accent-emerald)';
                    else if (quizSubmitted && chosen && !isRight) borderColor = 'var(--accent-danger)';
                    return (
                      <button
                        key={oIdx}
                        type="button"
                        className="cq-btn"
                        style={{ justifyContent: 'flex-start', textAlign: 'left', borderColor }}
                        onClick={() => !quizSubmitted && setQuizAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
                {quizSubmitted && (
                  <p style={{ fontSize: '0.82rem', color: 'var(--accent-emerald)', marginTop: 8 }}>{q.explanation}</p>
                )}
              </div>
            ))}
            <button type="button" className="cq-btn cq-btn-primary" onClick={handleSubmitQuiz}>
              Проверить ответы квиза
            </button>
          </div>
        )}

        {lessonTab === 'practice' && practicePuzzle && (
          <div className="cq-board-workspace">
            <ChessBoard2D
              fen={practiceFen}
              orientation={practicePuzzle ? (practicePuzzle.fen.split(' ')[1] === 'b' ? 'w' : 'b') : 'w'}
              movableColor={practicePuzzle ? (practicePuzzle.fen.split(' ')[1] === 'b' ? 'w' : 'b') : undefined}
              pieceSet={profile.settings.pieceSet}
              onMoveAttempt={handlePracticeMove}
            />
            <div className="cq-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="cq-badge cq-badge-accent">Практика по теме ступени</span>
              <h4 className="cq-title-md">Решено по уроку: {practiceSolvedCount} / {activeLesson.practiceTargetCount}</h4>
              <p className="cq-muted">Задача подобрана под твой уровень из базы Lichess CC0.</p>
              <button type="button" className="cq-btn cq-btn-sm" onClick={() => openCurator(practiceFen, activeLesson.title)}>
                <Sparkles size={14} /> Вопрос куратору
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Main Steps Overview ("Путь героя" + Grid Cards without locks!)
  const activeStep = steps.find((s) => s.id === selectedStepId) ?? steps[0];
  const stepLessons = allLessons.filter(
    (l) => l.stepId === activeStep?.id && (langFilter === 'all' || l.video.language === langFilter)
  );
  const completedTotal = (lessonProgList ?? []).filter((p) => p.status === 'completed').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="cq-section-head">
        <div>
          <span className="cq-badge cq-badge-accent">12 ступеней · без замков · {allLessons.length} уроков (RU/EN + VoT)</span>
          <h1 className="cq-title-xl" style={{ marginTop: 6 }}>Обучение и Ступени</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="cq-tabs" style={{ padding: 3 }}>
            <button type="button" className={`cq-tab ${viewMode === 'grid' ? 'active' : ''}`} onClick={() => setViewMode('grid')}>
              <Grid size={14} style={{ verticalAlign: '-2px' }} /> Сетка
            </button>
            <button type="button" className={`cq-tab ${viewMode === 'map' ? 'active' : ''}`} onClick={() => setViewMode('map')}>
              <MapIcon size={14} style={{ verticalAlign: '-2px' }} /> Путь героя
            </button>
          </div>
          <button type="button" className="cq-btn cq-btn-sm" onClick={() => setAddModalOpen(true)}>
            <Plus size={14} /> Добавить урок
          </button>
        </div>
      </div>

      {/* Hero Map OR Grid */}
      {viewMode === 'map' ? (
        <div
          className="cq-card-elevated"
          style={{
            display: 'flex',
            gap: 14,
            overflowX: 'auto',
            padding: '24px 16px',
            background: 'linear-gradient(120deg, var(--bg-surface-1), var(--bg-surface-2))',
          }}
        >
          {steps.map((st, idx) => {
            const isSelected = st.id === selectedStepId;
            const isRec = st.order === recommendedOrder;
            const isSkipped = skippedOrders.has(st.order) || examMap.get(st.id)?.passed;
            const offsetY = (idx % 2 === 0 ? -10 : 12);
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setSelectedStepId(st.id)}
                className="cq-card"
                style={{
                  minWidth: 165,
                  transform: `translateY(${offsetY}px)`,
                  borderColor: isSelected ? 'var(--accent-primary)' : isRec ? 'var(--accent-gold)' : 'var(--border-subtle)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  flexShrink: 0,
                }}
              >
                <div className="mono" style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                  Ступень {st.order} · {st.levelRange[0]}–{st.levelRange[1]}
                </div>
                <div style={{ fontWeight: 800, fontSize: '0.9rem', margin: '4px 0' }}>{st.title}</div>
                {isRec && <span className="cq-badge cq-badge-gold">Рекомендуется</span>}
                {!isRec && isSkipped && <span className="cq-badge cq-badge-accent">Освоено</span>}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="cq-grid-4">
          {steps.map((st) => {
            const isSelected = st.id === selectedStepId;
            const isRec = st.order === recommendedOrder;
            const examPassed = examMap.get(st.id)?.passed;
            const isDiagSkipped = skippedOrders.has(st.order);
            const doneInStep = allLessons.filter(
              (l) => l.stepId === st.id && progMap.get(l.id)?.status === 'completed'
            ).length;
            const totalInStep = Math.max(1, allLessons.filter((l) => l.stepId === st.id).length);
            const pct = examPassed ? 100 : Math.round((doneInStep / totalInStep) * 100);

            return (
              <div
                key={st.id}
                className="cq-card cq-card-interactive"
                style={{
                  cursor: 'pointer',
                  padding: 14,
                  borderColor: isSelected ? 'var(--accent-primary)' : isRec ? 'var(--accent-gold)' : 'var(--border-subtle)',
                  background: isSelected ? 'var(--bg-surface-2)' : 'var(--bg-surface-1)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
                onClick={() => setSelectedStepId(st.id)}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      #{st.order} · {st.levelRange[0]}–{st.levelRange[1]}
                    </span>
                    <span className="mono" style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--accent-primary)' }}>
                      {pct}%
                    </span>
                  </div>
                  <div style={{ fontWeight: 800, fontSize: '0.94rem', marginTop: 4 }}>{st.title}</div>
                </div>

                <div className="cq-progress-track" style={{ height: 5 }}>
                  <div className="cq-progress-fill" style={{ width: `${pct}%` }} />
                </div>

                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {isRec && <span className="cq-badge cq-badge-gold">Рекомендуется</span>}
                  {examPassed && <span className="cq-badge cq-badge-accent">Сдано экстерном</span>}
                  {!examPassed && isDiagSkipped && <span className="cq-badge">Освоено по диагностике</span>}
                  {st.order > recommendedOrder && !examPassed && <span className="cq-badge">Вызов</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Selected Step Detail + Lessons List */}
      {activeStep && (
        <div className="cq-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <span className="mono" style={{ fontSize: '0.78rem', color: 'var(--accent-primary)' }}>
                СТУПЕНЬ {activeStep.order} · {activeStep.levelRange[0]}–{activeStep.levelRange[1]} Elo · Прогресс всего: {completedTotal}/{allLessons.length}
              </span>
              <h2 className="cq-title-md" style={{ marginTop: 4 }}>{activeStep.title}</h2>
              <p className="cq-muted">{activeStep.subtitle}</p>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div className="cq-tabs" style={{ padding: 3 }}>
                {(['all', 'ru', 'en'] as const).map((lf) => (
                  <button
                    key={lf}
                    type="button"
                    className={`cq-tab ${langFilter === lf ? 'active' : ''}`}
                    style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                    onClick={() => setLangFilter(lf)}
                  >
                    {lf === 'all' ? 'Все (RU+EN)' : lf.toUpperCase()}
                  </button>
                ))}
              </div>
              <button type="button" className="cq-btn cq-btn-gold cq-btn-sm" onClick={() => startStepExam(activeStep)}>
                <FastForward size={14} /> Экзамен на пропуск (+200 ✦)
              </button>
            </div>
          </div>

          <div className="cq-grid-3">
            {stepLessons.map((les) => {
              const p = progMap.get(les.id);
              const done = p?.status === 'completed';
              return (
                <div
                  key={les.id}
                  className="cq-card cq-card-interactive"
                  style={{
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 10,
                    borderColor: done ? 'var(--accent-emerald)' : 'var(--border-subtle)',
                  }}
                >
                  <div>
                    <div style={{ position: 'relative', borderRadius: 10, overflow: 'hidden', marginBottom: 8 }}>
                      <img
                        src={les.video.thumbnail || `https://i.ytimg.com/vi/${les.video.id}/hqdefault.jpg`}
                        alt={les.title}
                        style={{ width: '100%', aspectRatio: '16/9', objectFit: 'cover', display: 'block' }}
                        loading="lazy"
                      />
                      <span
                        className="cq-badge cq-badge-accent"
                        style={{ position: 'absolute', top: 6, left: 6, background: 'rgba(9,13,20,0.86)' }}
                      >
                        {les.video.language.toUpperCase()} · {les.video.durationMin}м
                      </span>
                      {done && (
                        <span
                          className="cq-badge"
                          style={{ position: 'absolute', top: 6, right: 6, background: 'var(--accent-emerald)', color: '#041d1a' }}
                        >
                          ✓ Пройден
                        </span>
                      )}
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', lineHeight: 1.3 }}>{les.title}</div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 4 }}>{les.video.channel}</div>
                  </div>

                  <button type="button" className="cq-btn cq-btn-sm cq-btn-primary" onClick={() => openLesson(les)}>
                    <BookOpen size={14} /> Открыть урок
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Custom Lesson Modal */}
      {addModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(4,8,15,0.78)',
            zIndex: 85,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setAddModalOpen(false)}
        >
          <form
            className="cq-card-elevated"
            style={{ width: 'min(460px, 100%)', display: 'flex', flexDirection: 'column', gap: 12 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleAddCustomVideo}
          >
            <h3 className="cq-title-md">Добавить свой видеоурок (YouTube)</h3>
            <input
              className="cq-input"
              required
              value={newYtUrl}
              onChange={(e) => setNewYtUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
            />
            <input
              className="cq-input"
              value={newLessonTitle}
              onChange={(e) => setNewLessonTitle(e.target.value)}
              placeholder="Название (если оставить пустым — подтянется само)"
            />
            <select
              className="cq-select"
              value={newLessonLang}
              onChange={(e) => setNewLessonLang(e.target.value as 'ru' | 'en')}
            >
              <option value="ru">Русский (RU)</option>
              <option value="en">Английский (EN · под VoT)</option>
            </select>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="cq-btn" onClick={() => setAddModalOpen(false)}>Отмена</button>
              <button type="submit" className="cq-btn cq-btn-primary">Добавить в каталог</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
