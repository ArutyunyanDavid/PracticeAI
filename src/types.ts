export const DIFFICULTY_LABELS = {
  'wrong-notes': 'Playing wrong notes',
  tempo: 'Difficulty with tempo',
  'uneven-rhythm': 'Uneven rhythm',
  fingering: 'Fingering problems',
  tension: 'Hand tension or discomfort',
  other: 'Other',
} as const;

export interface StudentDifficulty {
  kind: keyof typeof DIFFICULTY_LABELS;
  details?: string;
}

export interface ScoreSummary {
  id: string;
  title: string;
  composer: string | null;
  filename: string;
  relativePath: string;
  format: '.mscz' | '.mscx' | '.musicxml' | '.xml' | '.mxl';
  modifiedAt: string;
  sizeBytes: number;
  requiresConversion: boolean;
  isValid: boolean;
  issue: string | null;
}

export interface SelectedMeasure {
  index: number;
  label: string;
}

export type MeasureSelection = [SelectedMeasure] | [SelectedMeasure, SelectedMeasure];

export interface PracticeExercise {
  title: string;
  explanationSentences: [string, string];
  musicXml: string;
}

export interface MeasureAnalysis {
  difficulty?: StudentDifficulty;
  analysisId: string;
  scoreId: string;
  scoreTitle: string;
  composer: string | null;
  measure: SelectedMeasure;
  measures: MeasureSelection;
  analysis: string;
  exercises: ExerciseSet['exercises'];
  exerciseSets: ExerciseSet[];
  hasMoreExercises: boolean;
  model: string;
  reasoningEffort: 'medium';
  generatedAt: string;
}

export interface ExerciseSet {
  id: string;
  generatedAt: string;
  exercises: [PracticeExercise] | [PracticeExercise, PracticeExercise];
}

export interface AnalysisResponse {
  requestId?: string;
  analysis: MeasureAnalysis;
}

export interface HealthStatus {
  ok: boolean;
  scoresDirectory: string;
  museScore: {
    available: boolean;
    path: string | null;
  };
}

export interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
  };
}
