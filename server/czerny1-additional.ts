import { z } from 'zod';
import type { Czerny1Passage } from './czerny1-practice.js';
import { AppError } from './errors.js';
import { ExerciseExplanationsSchema, type GeneratedPracticeExercise } from './exercise-musicxml.js';
import { EXERCISE_DIVISIONS, exerciseMeter, partitionExerciseVoice, validateExerciseRhythm } from './exercise-rhythm.js';
import type { WrittenRhythm } from './exercise-rhythm.js';
import { assertMusicXml, escapeXml } from './xml.js';

const ids = ['scale-dotted-rhythm-variations', 'scale-shifting-accents', 'scale-thumb-crossing', 'scale-legato-and-staccato'] as const;
const Method = z.object({
  id: z.enum(ids), exerciseNumber: z.number().int(), title: z.string().min(1),
  sourceInstructions: z.string().min(1), passes: z.array(z.string().min(1)), explanationSentences: ExerciseExplanationsSchema,
}).strict();
export const AdditionalScaleMethods = z.array(Method).length(ids.length).refine(methods =>
  methods.every((method, i) => method.id === ids[i] && method.exerciseNumber === 7 + i
    && method.passes.length === [2, 3, 1, 2][i]));

type SourceNote = Czerny1Passage['notes'][number];
interface ScaleEvent {
  note: SourceNote;
  onsetTicks: number;
  duration: WrittenRhythm;
  mark?: 'accent' | 'staccato';
  slur?: 'start' | 'stop';
}
const eighth: WrittenRhythm = { ticks: EXERCISE_DIVISIONS / 2, type: 'eighth' };
const dottedEighth: WrittenRhythm = { ticks: EXERCISE_DIVISIONS * 3 / 4, type: 'eighth', dots: 1 };
const sixteenth: WrittenRhythm = { ticks: EXERCISE_DIVISIONS / 4, type: '16th' };

function scalePass(id: typeof ids[number], pass: number, passage: Czerny1Passage): ScaleEvent[] {
  let onsetTicks = 0;
  if (id === 'scale-thumb-crossing') {
    if (!passage.thumbCrossings.length) {
      throw new AppError(422, 'CZERNY1_FINGERING_UNAVAILABLE', 'The score does not show a fingered thumb crossing in this passage.');
    }
    const events: ScaleEvent[] = [];
    for (const index of passage.thumbCrossings) {
      for (let attempt = 0; attempt < 2; attempt++) {
        for (const note of passage.notes.slice(index, index + 2)) {
          events.push({ note, onsetTicks, duration: eighth });
          onsetTicks += eighth.ticks;
        }
        onsetTicks += eighth.ticks; // Release and reset before the next pair.
      }
    }
    return events;
  }
  return passage.notes.map((note, i) => {
    const duration = id === 'scale-dotted-rhythm-variations'
      ? (i % 2 === pass ? dottedEighth : sixteenth) : eighth;
    const event: ScaleEvent = { note, onsetTicks, duration };
    onsetTicks += duration.ticks;
    if (id === 'scale-shifting-accents' && i % 3 === pass) event.mark = 'accent';
    if (id === 'scale-legato-and-staccato') {
      if (pass === 1) event.mark = 'staccato';
      else if (i === 0) event.slur = 'start';
      else if (i === passage.notes.length - 1) event.slur = 'stop';
    }
    return event;
  });
}

export function generateAdditionalScaleExercise(method: z.infer<typeof Method>, passage: Czerny1Passage): GeneratedPracticeExercise {
  const title = `${passage.hand === 'right' ? 'Right' : 'Left'} Hand: ${method.title}`;
  const meter = exerciseMeter(); // No. 1 uses 4/4 throughout.
  let measureNumber = 0;
  const measures = method.passes.flatMap((label, pass) => {
    const events = scalePass(method.id, pass, passage);
    const last = events[events.length - 1];
    const count = Math.ceil((last.onsetTicks + last.duration.ticks) / meter.ticks);
    return partitionExerciseVoice(events, meter.ticks, count).map((bar, index) => {
      const notes = bar.map(({ source, duration, tieStart, tieStop, onsetTicks }, i) => {
        const note = source?.note;
        const pitch = note?.pitch;
        const slur = source?.slur;
        const ties = [...(tieStop ? ['stop'] : []), ...(tieStart ? ['start'] : [])];
        const marks = [
          ...ties.map(type => `<tied type="${type}"/>`),
          (slur === 'start' && !tieStop) || (slur === 'stop' && !tieStart) ? `<slur number="1" type="${slur}"/>` : '',
          note?.finger ? `<technical><fingering>${note.finger}</fingering></technical>` : '',
          source?.mark && !tieStop ? `<articulations><${source.mark}/></articulations>` : '',
        ].join('');
        const onSameBeat = (j: number) => bar[j]?.source && Math.floor(bar[j].onsetTicks / EXERCISE_DIVISIONS) === Math.floor(onsetTicks / EXERCISE_DIVISIONS);
        const beam = note && (onSameBeat(i - 1) ? 'end' : onSameBeat(i + 1) ? 'begin' : null);
        return [
          '<note>', pitch ? `<pitch><step>${pitch.step}</step><alter>${pitch.alter}</alter><octave>${pitch.octave}</octave></pitch>` : '<rest/>',
          `<duration>${duration.ticks}</duration>`, ...ties.map(type => `<tie type="${type}"/>`),
          `<voice>1</voice><type>${duration.type}</type>`, '<dot/>'.repeat(duration.dots ?? 0),
          '<staff>1</staff>', beam ? `<beam number="1">${beam}</beam>` : '',
          marks ? `<notations>${marks}</notations>` : '', '</note>',
        ].join('');
      }).join('');
      return [
        `<measure number="${++measureNumber}">`,
        !index && pass ? '<print new-system="yes"/>' : '',
        measureNumber === 1 ? `<attributes><divisions>${EXERCISE_DIVISIONS}</divisions><key><fifths>${passage.fifths}</fifths>${passage.mode ? `<mode>${escapeXml(passage.mode)}</mode>` : ''}</key>${meter.xml}<clef>${passage.hand === 'right' ? '<sign>G</sign><line>2</line>' : '<sign>F</sign><line>4</line>'}</clef></attributes>` : '',
        !index ? `<direction placement="above"><direction-type><words>${escapeXml(label)}</words></direction-type></direction>` : '',
        notes, '</measure>',
      ].join('');
    });
  });
  const musicXml = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><work><work-title>${escapeXml(title)}</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${measures.join('')}</part></score-partwise>`;
  assertMusicXml(musicXml);
  validateExerciseRhythm(musicXml);
  return { title, musicXml, explanationSentences: [...method.explanationSentences] as [string, string] };
}
