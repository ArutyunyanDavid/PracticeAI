import { DifficultyPanel } from './DifficultyPanel';
import { DIFFICULTY_LABELS } from '../types';
import {
  AlertCircle,
  BrainCircuit,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  MeasureAnalysis,
  ScoreSummary,
  MeasureSelection,
  PracticeExercise,
  StudentDifficulty,
} from '../types';
import { ExerciseNotation } from './ExerciseNotation';
import { selectionLabel } from '../selection';

interface PracticeAssistantProps {
  score: ScoreSummary;
  difficulty: StudentDifficulty | null;
  onDifficultyChange: (value: StudentDifficulty | null) => void;
  selection: MeasureSelection | null;
  analysis: MeasureAnalysis | null;
  analysisError: string | null;
  loadingMeasure: MeasureSelection | null;
  loadingMoreExercises: boolean;
  canRequestMore: boolean;
  selectedMeasurePending: boolean;
  onClear: () => void;
  onPrepareAnalyze: (measure: MeasureSelection) => void;
  onAnalyze: () => void;
  onMoreExercises: () => void;
  onCleanExercises: () => void;
}

function ExerciseCard({ exercise, exerciseNumber }: { exercise: PracticeExercise; exerciseNumber: number }) {
  return (
    <article
      data-testid="practice-exercise"
      className="rounded-xl bg-slate-50 p-3.5"
      aria-label={`Exercise ${exerciseNumber}: ${exercise.title}`}
    >
      <div className="flex items-start gap-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-sage-100 text-xs font-bold text-sage-700">
          {exerciseNumber}
        </span>
        <div className="min-w-0">
          <h5 className="text-sm font-semibold leading-5 text-slate-800">
            {exercise.title}
          </h5>
        </div>
      </div>
      <ExerciseNotation
        musicXml={exercise.musicXml}
        title={exercise.title}
        exerciseNumber={exerciseNumber}
      />
      <dl className="mt-3 space-y-2 text-xs leading-5">
        {exercise.explanationSentences.map((description, index) => (
          <div key={index}>
            <dt className="font-semibold text-slate-700">{index === 0 ? 'What This Exercise Develops:' : 'How to Practice:'}</dt>
            <dd data-testid="exercise-explanation-sentence" className="text-slate-600">{description}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

export function PracticeAssistant({
  score,
  difficulty,
  onDifficultyChange,
  selection,
  analysis,
  analysisError,
  loadingMeasure,
  loadingMoreExercises,
  canRequestMore,
  selectedMeasurePending,
  onClear,
  onPrepareAnalyze,
  onAnalyze,
  onMoreExercises,
  onCleanExercises,
}: PracticeAssistantProps) {
  return (
    <aside className="flex h-full flex-col bg-white">
      <div className="border-b border-slate-200 px-4 py-4">
        <div className="flex items-start gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-sage-100 text-sage-700">
            <BrainCircuit aria-hidden="true" className="size-4.5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-ink">Practice Assistant</h2>
            <p className="mt-0.5 text-xs leading-4 text-slate-500">Focused feedback for your selected measure.</p>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        <section>
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <h3 className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">Selected measure</h3>
            {selection && (
              <button type="button" onClick={onClear} className="text-xs font-semibold text-sage-700 hover:text-sage-900">
                Clear
              </button>
            )}
          </div>

          <div className={`rounded-xl border p-3.5 ${selection ? 'border-sage-200 bg-sage-50' : 'border-dashed border-slate-300 bg-slate-50'}`}>
            {selection ? (
              <div className="flex items-center gap-3">
                {selection.map((measure) => <span
                  key={measure.index}
                  data-selected-measure={measure.index}
                  className="grid size-9 shrink-0 place-items-center rounded-lg bg-white text-sm font-bold text-sage-700 shadow-sm"
                >
                  {measure.label}
                </span>)}
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-sage-900">{selectionLabel(selection)}</p>
                  <p className="mt-0.5 truncate text-[11px] text-sage-700/75">{score.title}</p>
                </div>
              </div>
            ) : (
              <>
                <p className="text-sm font-semibold text-slate-500">No measure selected</p>
                <p className="mt-1 text-xs leading-4 text-slate-400">Click a measure in the score to select it.</p>
              </>
            )}
          </div>
          {selection && <p className="mt-2 text-[11px] leading-4 text-slate-500">Click another measure to move the highlight. Your exercises stay visible until a new analysis succeeds.</p>}
        </section>

        {selection && <DifficultyPanel key={selection.map(m => m.index).join('-')} value={difficulty} onChange={onDifficultyChange} />}

        <button
          type="button"
          disabled={!selection || selectedMeasurePending || (difficulty?.kind === 'other' && !difficulty.details?.trim())}
          onPointerDown={() => {
            if (selection && !selectedMeasurePending) onPrepareAnalyze(selection);
          }}
          onClick={onAnalyze}
          className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-ink px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-sage-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
        >
          {selectedMeasurePending
            ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            : <Sparkles aria-hidden="true" className="size-4" />}
          {selectedMeasurePending ? 'Analysis in progress…' : 'Analyze Measure'}
        </button>
        <p className="mt-1.5 text-center text-[11px] leading-4 text-slate-400">Find out what makes this passage tricky and how to practice it.</p>

        {loadingMeasure && (
          <div className="mt-4 flex gap-2.5 rounded-xl border border-sage-200 bg-sage-50 p-3 text-sage-800" role="status">
            <LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin" />
            <div>
              <p className="text-xs font-semibold">{loadingMoreExercises ? 'Finding new exercises for' : 'Analyzing'} {selectionLabel(loadingMeasure).toLowerCase()}</p>
              <p className="mt-0.5 text-[11px] leading-4 text-sage-700">{loadingMoreExercises ? 'Your current exercises stay visible while the next set is prepared.' : 'Your feedback and exercises will appear here when they are ready.'}</p>
            </div>
          </div>
        )}

        {analysisError && (
          <div className="mt-4 flex gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-red-800" role="alert">
            <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="text-xs font-semibold">Your exercises are unchanged</p>
              <p className="mt-0.5 text-[11px] leading-4 text-red-700">{analysisError}</p>
            </div>
          </div>
        )}

        <section className="mt-5" aria-label="Current measure analysis">
          <h3 className="mb-2.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">Analysis & exercises</h3>
          {analysis ? (
            <div data-testid="measure-analysis" className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 p-4">
                <div className="flex items-center gap-2 text-sage-700">
                  <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
                  <span className="text-xs font-bold uppercase tracking-[0.1em]">{selectionLabel(analysis.measures)}</span>
                </div>
                <h4 className="mt-2 text-sm font-semibold leading-5 text-ink">{analysis.scoreTitle}</h4>
                {analysis.composer && <p className="mt-0.5 text-xs text-slate-400">{analysis.composer}</p>}
                {analysis.difficulty && <p data-testid="analysis-difficulty" className="mt-2 break-words text-xs text-sage-700">
                  Your focus: {DIFFICULTY_LABELS[analysis.difficulty.kind]}{analysis.difficulty.details ? `: ${analysis.difficulty.details}` : ''}
                </p>}
                <h5 className="mt-3 text-xs font-semibold text-slate-800">Why this passage is tricky</h5>
                <p data-testid="measure-feedback" className="mt-1 whitespace-pre-line text-[13px] leading-5 text-slate-600">{analysis.analysis}</p>
              </div>

              <div className="space-y-3 p-3">
                <ol className="space-y-5" aria-label="Exercise sets">
                  {analysis.exerciseSets.map((set, setIndex) => (
                    <li key={set.id} data-testid="exercise-set" className="space-y-3" aria-label={`Exercise set ${setIndex + 1}`}>
                      <h4 className="text-xs font-bold text-sage-800">Set {setIndex + 1}</h4>
                      {set.exercises.map((exercise, index) => (
                        <ExerciseCard key={`${set.id}-${index}`} exercise={exercise} exerciseNumber={index + 1} />
                      ))}
                    </li>
                  ))}
                </ol>
                {analysis.exerciseSets.length === 0 && (
                  <p role="status" className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">Exercises cleared from view.{analysis.hasMoreExercises && ' Your next set will use new practice patterns.'}</p>
                )}
                {analysis.hasMoreExercises && (
                  <>
                    <button
                      type="button"
                      data-preserve-measure-selection
                      onClick={onMoreExercises}
                      disabled={Boolean(loadingMeasure) || !canRequestMore}
                      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-sage-700 px-4 text-sm font-semibold text-white transition hover:bg-sage-800 disabled:cursor-wait disabled:opacity-60"
                    >
                      {loadingMoreExercises
                        ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
                        : <RefreshCw aria-hidden="true" className="size-4" />}
                      {loadingMoreExercises ? 'Preparing new exercises…' : analysis.exerciseSets.length === 0 ? 'Generate Exercises' : 'Give More Exercises'}
                    </button>
                    <p className="text-center text-[11px] leading-4 text-slate-500">Add the next set of exercises for {selectionLabel(analysis.measures).toLowerCase()}.</p>
                  </>
                )}
                <button
                  type="button"
                  data-preserve-measure-selection
                  onClick={onCleanExercises}
                  disabled={Boolean(loadingMeasure) || analysis.exerciseSets.length === 0}
                  className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  Clean exercises
                </button>
                <p className="text-center text-[11px] leading-4 text-slate-400">Clear the list while remembering exercises already used. Analyzing a different measure starts fresh.</p>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-7 text-center">
              <BrainCircuit aria-hidden="true" className="mx-auto size-5 text-slate-300" />
              <p className="mt-2 text-xs font-medium text-slate-500">No analysis yet</p>
              <p className="mt-1 text-[11px] leading-4 text-slate-400">Select a measure, then click Analyze Measure.</p>
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
