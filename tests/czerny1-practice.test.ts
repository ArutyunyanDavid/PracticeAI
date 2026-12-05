import { describe, expect, it, vi } from 'vitest';
import { XMLParser } from 'fast-xml-parser';
import { extractMeasureForAnalysis } from '../server/measure.js';
import { czerny1ExerciseCandidates, detectCzerny1Passage, generateCzerny1Exercise, getCzerny1PracticeRules } from '../server/czerny1-practice.js';
import { validateExerciseRhythm } from '../server/exercise-rhythm.js';
import { OpenAIService } from '../server/openai.js';
import type { AnalysisInput } from '../server/openai.js';

const filename = 'Czerny_Etude_1.mscz';
const analysis = 'This scale passage needs even finger movement and a relaxed hand. Practice the printed finger patterns slowly before increasing the speed.';
const rules = getCzerny1PracticeRules();
function source(options: { both?: boolean; fingers?: boolean; printed?: (number | null)[]; printedStaff?: number; fifths?: number; sequence?: string[] } = {}) {
  const sequence = options.sequence ?? ['C', 'D', 'E', 'F', 'G', 'F', 'E', 'D'];
  const notes = (staff: number) => sequence.map((step, i) => {
    const position = 'CDEFG'.indexOf(step);
    const finger = options.printed && (!options.printedStaff || options.printedStaff === staff)
      ? options.printed[i] : options.fingers ? (staff === 1 ? position + 1 : 5 - position) : null;
    return `<note><pitch><step>${step}</step>${step === 'F' && options.fifths === 1 ? '<alter>1</alter>' : ''}<octave>${staff === 1 ? 4 : 3}</octave></pitch><duration>1</duration><voice>${staff}</voice><type>16th</type><staff>${staff}</staff>${finger ? `<notations><technical><fingering>${finger}</fingering></technical></notations>` : ''}</note>`;
  }).join('');
  return `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>4</divisions><key><fifths>${options.fifths ?? 0}</fifths></key><time><beats>2</beats><beat-type>2</beat-type></time><staves>2</staves></attributes>${notes(1)}${options.both ? `<backup><duration>${sequence.length}</duration></backup>${notes(2)}` : ''}</measure></part></score-partwise>`;
}
const context = (options = {}) => detectCzerny1Passage(filename, extractMeasureForAnalysis(source(options), 0))!;
const events = (xml: string, measure: number, voice = '1') => extractMeasureForAnalysis(xml, measure).parts[0].events.filter(e => e.kind === 'note' && e.voice === voice);
const finger = (e: Record<string, unknown>) => Number((e.technical as Array<{name: string; value: string}>).find(x => x.name === 'fingering')!.value);
const marks = (e: Record<string, unknown>) => ((e.articulations ?? []) as Array<{name: string}>).map(x => x.name);
const tieTypes = (e: Record<string, unknown>) => [...new Set(((e.ties ?? []) as Array<{attributes: {type: string}}>).map(t => t.attributes.type))];
function exercise(number: number, hand: 'right' | 'left' = 'right', options = {}) {
  const passage = context({ both: true, ...options }).passages.find(p => p.hand === hand)!;
  return generateCzerny1Exercise(rules.methods[number - 1].id, passage);
}
function input(options = {}): AnalysisInput {
  return { scoreId: 'test', scoreTitle: 'Czerny No. 1', scoreFilename: filename, composer: 'Carl Czerny', measure: extractMeasureForAnalysis(source(options), 0) };
}

describe('Czerny No. 1 exact teaching rules', () => {
  it('detects both hands, preserves printed fingers, and derives missing five-finger positions', () => {
    const detected = context({ both: true, fingers: true });
    expect(detected.passages.map(p => p.hand)).toEqual(['right', 'left']);
    expect(detected.passages[0].notes.map(n => n.finger)).toEqual([1, 2, 3, 4, 5, 4, 3, 2]);
    expect(detected.passages[1].notes.map(n => n.finger)).toEqual([5, 4, 3, 2, 1, 2, 3, 4]);
    expect(detected.passages.every(p => !p.fingeringsDerived)).toBe(true);
    expect(context().passages[0].fingeringsDerived).toBe(true);
    expect(detectCzerny1Passage('Other.mscz', input().measure)).toBeNull();
  });

  it('does not bridge a rest to invent a scale passage', () => {
    const xml = source({ sequence: ['C', 'D', 'E'] }).replace('<pitch><step>D</step><octave>4</octave></pitch>', '<rest/>');
    expect(detectCzerny1Passage(filename, extractMeasureForAnalysis(xml, 0))).toBeNull();
  });

  it.each([1, 2, 3, 4, 5, 6])('writes method %i in 4/4 with original key and visible fingers', number => {
    const xml = exercise(number, 'right', { fifths: 1, fingers: true }).musicXml;
    const doc = new XMLParser({ ignoreAttributes: false }).parse(xml)['score-partwise'];
    const bars = doc.part.measure;
    expect(bars).toHaveLength(number === 5 ? 3 : 2);
    bars.forEach((bar: any, i: number) => {
      expect((bar.attributes ?? bars[0].attributes).time).toEqual({ beats: 4, 'beat-type': 4 });
      expect((bar.attributes ?? bars[0].attributes).key.fifths).toBe(1);
      const notes = events(xml, i);
      expect(notes).toHaveLength(number === 5 ? 12 : 8);
      expect(notes.every(n => n.type === 'eighth' && finger(n) >= 1 && finger(n) <= 5)).toBe(true);
      expect(notes.reduce((sum, n) => sum + Number(n.durationQuarterNotes), 0)).toBeCloseTo(4, 4);
      expect(notes[0].onsetQuarterNotes).toBe(0);
    });
  });

  it('repeats or truncates the original notes and applies accents, staccato and tenuto only to finger 4', () => {
    for (const sequence of [['E', 'F', 'G'], ['C','D','E','F','G','F','E','D','C','D']]) {
      for (const number of [1, 2]) {
        const xml = exercise(number, 'right', { sequence, fingers: true }).musicXml;
        for (let bar = 0; bar < 2; bar++) {
          const notes = events(xml, bar);
          expect(notes.map(n => (n.pitch as any).step)).toEqual(Array.from({length: 8}, (_, i) => sequence[i % sequence.length]));
          notes.forEach(n => expect(marks(n)).toEqual(finger(n) === 4 ? (number === 1 ? (bar === 0 ? ['accent'] : []) : [bar === 0 ? 'staccato' : 'tenuto']) : []));
        }
      }
    }
    const xml = exercise(1).musicXml;
    expect(xml).toContain('Lift finger 4 higher than usual before playing.');
    expect(xml).toContain('Return to natural finger movement.');
  });

  it.each([3, 4, 5])('method %i holds its note with one attack and simultaneous tied voices across every bar', number => {
    const xml = exercise(number).musicXml;
    const bars = number === 5 ? 3 : 2;
    const held = Array.from({length: bars}, (_, i) => events(xml, i, '2')).flat();
    expect(held).toHaveLength(bars * 8);
    expect(held.filter(n => !tieTypes(n).includes('stop'))).toHaveLength(1);
    held.forEach((n, i) => {
      expect(tieTypes(n).sort()).toEqual((i === 0 ? ['start'] : i === held.length - 1 ? ['stop'] : ['start', 'stop']).sort());
      expect(finger(n)).toBe(number === 4 ? 3 : 5);
      expect(n.pitch).toEqual(held[0].pitch);
    });
    for (let bar = 0; bar < bars; bar++) {
      expect(Number(events(xml, bar, '2')[0].onsetQuarterNotes)).toBeCloseTo(0, 4);
      expect(events(xml, bar, '2').reduce((sum, n) => sum + Number(n.durationQuarterNotes), 0)).toBe(4);
      expect(events(xml, bar).every(n => JSON.stringify(n.pitch) !== JSON.stringify(held[0].pitch))).toBe(true);
    }
  });

  it('method 4 always derives a complete natural position and reverses the left-hand finger assignment', () => {
    for (const hand of ['right', 'left'] as const) {
      const xml = exercise(4, hand, { sequence: ['C', 'D', 'E'] }).musicXml;
      expect(events(xml, 0).map(finger)).toEqual([1,2,4,5,4,2,1,2]);
      expect(events(xml, 1).map(finger)).toEqual([5,4,2,1,2,4,5,4]);
      expect(events(xml, 0).map(n => (n.pitch as any).step)).toEqual(hand === 'right' ? ['C','D','F','G','F','D','C','D'] : ['G','F','D','C','D','F','G','F']);
      expect((events(xml, 0, '2')[0].pitch as any).step).toBe('E');
    }
    const xml = exercise(4, 'right', { sequence: ['C','D','E'], fifths: 1 }).musicXml;
    expect(events(xml, 0).find(n => (n.pitch as any).step === 'F')!.pitch).toMatchObject({ alter: 1 });
  });

  it('uses the specified patterns and accent shifting in methods 3, 5 and 6', () => {
    const third = exercise(3).musicXml;
    for (let bar = 0; bar < 2; bar++) {
      expect(events(third, bar).map(finger)).toEqual([3,4,3,4,3,4,3,4]);
      events(third, bar).forEach(n => expect(marks(n)).toEqual(finger(n) === bar + 3 ? ['accent'] : []));
    }
    const fifth = exercise(5).musicXml;
    for (let bar = 0; bar < 3; bar++) {
      expect(events(fifth, bar).map(finger)).toEqual([3,4,3,4,3,4,3,4,3,4,3,4]);
      events(fifth, bar).forEach((n, i) => {
        expect(marks(n)).toEqual(i % 3 === bar ? ['accent'] : []);
        expect(n.durationQuarterNotes).toBeCloseTo(1 / 3, 5);
      });
    }
    expect((fifth.match(/<actual-notes>3<\/actual-notes>/g) ?? [])).toHaveLength(36);
    const sixth = exercise(6).musicXml;
    expect(events(sixth, 0).map(finger)).toEqual([3,4,5,4,3,4,5,4]);
    expect(events(sixth, 1).map(finger)).toEqual([5,4,3,4,5,4,3,4]);
    [0,1].flatMap(bar => events(sixth, bar)).forEach(n => expect(marks(n)).toEqual(finger(n) === 4 ? ['accent'] : []));
  });

  it.each([false, true])('routes the rules to AI, includes method 4 first, and exhausts all hand-specific methods (both=%s)', async both => {
    const analyze = vi.fn(async () => ({ analysis }));
    const service = new OpenAIService({ apiKey: 'test', model: 'test', transport: { probe: async () => {}, analyze } });
    const request = input({ both, fingers: true });
    let result = await service.analyze(request);
    expect(result.exercises[0].title).toContain('Holding Finger 3');
    if (both) expect(result.exercises[1].title).toContain('Left Hand: Holding Finger 3');
    const prepared = (analyze.mock.calls as unknown as Array<[string, AnalysisInput]>)[0][1];
    expect(prepared.czerny1Practice!.rules).toBe(rules);
    expect(prepared.octavePractice).toBeNull();
    const exerciseCount = both ? 18 : 9; // Natural five-finger position, with no thumb crossing.
    const sets = Math.ceil(exerciseCount / 2);
    for (let i = 1; i < sets; i++) {
      expect(result.hasMoreExercises).toBe(true);
      const previousAnalysisId = result.analysisId;
      result = await service.analyze({ ...request, previousAnalysisId });
      expect(await service.analyze({ ...request, previousAnalysisId })).toEqual(result);
    }
    expect(result.exerciseSets).toHaveLength(sets);
    expect(result.exercises).toHaveLength(both ? 2 : 1);
    expect(new Set(result.exerciseSets.flatMap(s => s.exercises.map(e => e.title))).size).toBe(exerciseCount);
    expect(result.hasMoreExercises).toBe(false);
    expect(await service.analyze({ ...request, previousAnalysisId: result.analysisId })).toEqual(result);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it('rejects unrelated AI notation rather than silently falling back to generic exercises', async () => {
    const service = new OpenAIService({ apiKey: 'test', model: 'test', transport: { probe: async () => {}, analyze: async () => ({ analysis, exercises: [] }) } });
    await expect(service.analyze(input())).rejects.toMatchObject({ code: 'OPENAI_INVALID_RESPONSE' });
  });
});

describe('additional No. 1 scale methods', () => {
  const crossing = 'scale-thumb-crossing';
  it.each([
    ['right', ['D','E','F','G'], [2,3,1,2]],
    ['right', ['G','F','E','D'], [2,1,3,2]],
    ['left', ['D','E','F','G'], [2,1,3,2]],
    ['left', ['G','F','E','D'], [2,3,1,2]],
  ] as const)('isolates the printed %s crossing in %j', (hand, sequence, printed) => {
    const ctx = context({ both: true, fingers: true, sequence, printed, printedStaff: hand === 'right' ? 1 : 2 });
    const passage = ctx.passages.find(p => p.hand === hand)!;
    expect(passage.thumbCrossings).toEqual([1]);
    expect(czerny1ExerciseCandidates(ctx).filter(c => c.methodId.startsWith(crossing)).map(c => c.methodId))
      .toEqual([`${crossing}:${passage.id}`]);
    const xml = generateCzerny1Exercise(crossing, passage).musicXml;
    validateExerciseRhythm(xml);
    const notes = events(xml, 0);
    expect(notes.filter(n => n.pitch).map(finger)).toEqual([printed[1], printed[2], printed[1], printed[2]]);
    expect(notes.filter(n => n.pitch).map(n => (n.pitch as { step: string }).step))
      .toEqual([sequence[1], sequence[2], sequence[1], sequence[2]]);
    expect(notes[2].rest).toBeTruthy();
  });

  it.each([[2,3,4,5], [2,null,1,2], [null,null,null,null]])('rejects a crossing without two supporting printed fingers (%j)', (...printed) => {
    const ctx = context({ sequence: ['D','E','F','G'], printed });
    expect(ctx.passages[0].thumbCrossings).toEqual([]);
    expect(czerny1ExerciseCandidates(ctx).some(c => c.methodId.startsWith(crossing))).toBe(false);
    expect(() => generateCzerny1Exercise(crossing, ctx.passages[0])).toThrow(/fingered thumb crossing/);
  });

  it.each(['scale-dotted-rhythm-variations', 'scale-shifting-accents', 'scale-legato-and-staccato'])(
    'preserves the entire fingered scale and the notated changes across barlines for %s', id => {
      const passage = context({ sequence: ['C','D','E','F','G','F','E','D','C','D','E'], fingers: true, fifths: 1 }).passages[0];
      const xml = generateCzerny1Exercise(id, passage).musicXml;
      validateExerciseRhythm(xml);
      expect(xml).toContain('<fifths>1</fifths>');
      const passes = id === 'scale-shifting-accents' ? 3 : 2;
      expect(xml.match(/<measure\b/g)).toHaveLength(passes * 2);
      for (let pass = 0; pass < passes; pass++) {
        const notes = [2 * pass, 2 * pass + 1].flatMap(bar => events(xml, bar)).filter(n => n.pitch);
        expect(notes.map(finger)).toEqual(passage.notes.map(n => n.finger));
        expect(notes.map(n => n.pitch)).toEqual(passage.notes.map(n => n.pitch));
        notes.forEach((note, i) => {
          if (id === 'scale-dotted-rhythm-variations') {
            const long = i % 2 === pass;
            expect([note.type, note.dots ?? 0, note.durationQuarterNotes]).toEqual(long ? ['eighth', 1, 0.75] : ['16th', 0, 0.25]);
          } else if (id === 'scale-shifting-accents') {
            expect(marks(note)).toEqual(i % 3 === pass ? ['accent'] : []);
          } else {
            expect(marks(note)).toEqual(pass === 1 ? ['staccato'] : []);
            const end = i === 0 ? 'start' : i === notes.length - 1 ? 'stop' : undefined;
            if (pass === 0 && end) expect(note.slurs).toMatchObject([{ attributes: { type: end } }]);
            else expect(note.slurs).toBeUndefined();
          }
        });
      }
    });
});

describe('Personalized Czerny No. 1 exercises', () => {
  function personalizedTransport() {
    return vi.fn(async (_model: string, request: AnalysisInput) => {
      const choice = request.ruleChoice!;
      const required = choice.candidates.filter(c => choice.requiredCandidateIds.includes(c.id));
      const others = choice.candidates.filter(c => !choice.requiredCandidateIds.includes(c.id));
      const preferred = request.difficulty?.kind === 'uneven-rhythm'
        ? others.filter(c => c.methodId.startsWith('triplet-accents-held-fifth'))
        : request.difficulty?.kind === 'fingering' ? others.filter(c => c.exercise.title.includes('Fourth-Finger Release')) : [];
      const selected = [...required, ...preferred, ...others.filter(c => !preferred.includes(c))].slice(0, 2);
      return { analysis, exercises: selected.map(c => {
        const [skill, practice] = c.exercise.explanationSentences;
        return { candidateId: c.id, explanationSentences: [skill,
          practice.includes('. ') ? practice : `${practice} Pause briefly between complete repetitions.`,
        ] };
      }) };
    });
  }

  it('uses the reported difficulty to choose a complementary method while always including exercise 4', async () => {
    const analyze = personalizedTransport();
    const service = new OpenAIService({ apiKey: 'test', model: 'test', transport: { probe: async () => {}, analyze } });
    const request = { ...input(), difficulty: { kind: 'uneven-rhythm' as const } };
    const first = await service.analyze(request);
    expect(first.exercises[0].title).toContain('Holding Finger 3');
    expect(first.exercises[1].title).toContain('Triplet Accent');
    const more = await service.analyze({ ...request, previousAnalysisId: first.analysisId });
    expect(more.exerciseSets).toHaveLength(2);
    expect(analyze.mock.calls[1][1].difficulty).toEqual(request.difficulty);
    expect(more.exercises.every(e => !first.exercises.some(old => old.title === e.title))).toBe(true);
    expect(more.exercises.every(e => !first.exercises.some(old => old.explanationSentences[1] === e.explanationSentences[1]))).toBe(true);
    expect(await service.analyze({ ...request, previousAnalysisId: first.analysisId })).toEqual(more);
    expect(analyze).toHaveBeenCalledTimes(2);
  });

  it('preserves separate required exercise 4 patterns for both hands', async () => {
    const analyze = personalizedTransport();
    const service = new OpenAIService({ apiKey: 'test', model: 'test', transport: { probe: async () => {}, analyze } });
    const first = await service.analyze({ ...input({ both: true }), difficulty: { kind: 'fingering' } });
    expect(first.exercises.map(e => e.title)).toEqual([
      expect.stringContaining('Right Hand: Holding Finger 3'), expect.stringContaining('Left Hand: Holding Finger 3'),
    ]);
  });

  it('allows the same measure to produce different rule exercises for rhythm and fingering difficulties', async () => {
    const analyze = personalizedTransport();
    const service = new OpenAIService({ apiKey: 'test', model: 'test', transport: { probe: async () => {}, analyze } });
    const rhythm = await service.analyze({ ...input(), difficulty: { kind: 'uneven-rhythm' } });
    const fingering = await service.analyze({ ...input(), difficulty: { kind: 'fingering' } });
    expect(rhythm.exercises[0].musicXml).toBe(fingering.exercises[0].musicXml); // Mandatory Exercise 4.
    expect(rhythm.exercises[1].title).toContain('Triplet Accent');
    expect(fingering.exercises[1].title).toContain('Fourth-Finger Release');
    expect(rhythm.exercises[1].musicXml).not.toBe(fingering.exercises[1].musicXml);
  });

  it.each([{ kind: 'tension' as const }, { kind: 'other' as const, details: 'My hand hurts during fast passages.' }])('avoids high-lift and maximum-speed methods for %j', async difficulty => {
    const analyze = personalizedTransport();
    const service = new OpenAIService({ apiKey: 'test', model: 'test', transport: { probe: async () => {}, analyze } });
    const request = { ...input(), difficulty };
    let last = await service.analyze(request);
    for (let i = 1; i < 4; i++) {
      expect(last.hasMoreExercises).toBe(true);
      last = await service.analyze({ ...request, previousAnalysisId: last.analysisId });
    }
    for (const [, prepared] of analyze.mock.calls) {
      expect(prepared.ruleChoice!.candidates.some(c => /High Lift|Repeated Three-Finger/.test(c.exercise.title))).toBe(false);
    }
    expect(last.exerciseSets.map(set => set.exercises.length)).toEqual([2, 2, 2, 1]);
    expect(last.hasMoreExercises).toBe(false);
    expect(await service.analyze({ ...request, previousAnalysisId: last.analysisId })).toEqual(last);
    expect(analyze).toHaveBeenCalledTimes(4);
  });

  it('returns the last safe preset with its personalized advice and leaves history intact after an invalid response', async () => {
    const options = { sequence: ['C', 'D', 'E', 'F', 'G'], fifths: 1 };
    const request = { ...input(options), difficulty: { kind: 'tension' as const } };
    const analyze = personalizedTransport();
    const service = new OpenAIService({ apiKey: 'test', model: 'test', transport: { probe: async () => {}, analyze } });
    const first = await service.analyze(request);
    expect(first.exercises).toHaveLength(2);
    expect(first.hasMoreExercises).toBe(true);
    const second = await service.analyze({ ...request, previousAnalysisId: first.analysisId });
    const third = await service.analyze({ ...request, previousAnalysisId: second.analysisId });
    const next = { ...request, previousAnalysisId: third.analysisId };
    const lastMethod = rules.additionalExercises.methods[3];
    const passage = context(options).passages[0];
    const candidateId = `${lastMethod.id}:${passage.id}`;
    const explanationSentences = ['Changing the release develops control with a relaxed hand.', 'Practice the two touches slowly and stop if your hand hurts.'];
    const finalChoice = { candidateId, explanationSentences };
    for (const invalid of [[finalChoice, finalChoice], [{ ...finalChoice, candidateId: 'unavailable' }]]) {
      analyze.mockResolvedValueOnce({ analysis, exercises: invalid });
      await expect(service.analyze(next)).rejects.toMatchObject({ code: 'OPENAI_INVALID_RESPONSE' });
    }
    analyze.mockResolvedValueOnce({ analysis, exercises: [finalChoice] });
    const last = await service.analyze(next);
    expect(analyze.mock.calls.at(-1)![1].ruleChoice!.candidates.map(c => c.id)).toEqual([candidateId]);
    expect(last.exercises).toEqual([{ ...generateCzerny1Exercise(lastMethod.id, passage), explanationSentences }]);
    expect(last.exerciseSets.map(set => set.exercises.length)).toEqual([2, 2, 2, 1]);
    expect(last.exerciseSets[0]).toEqual(first.exerciseSets[0]);
    expect(last.hasMoreExercises).toBe(false);
    expect(await service.analyze(next)).toEqual(last);
    expect(await service.analyze({ ...request, previousAnalysisId: last.analysisId })).toEqual(last);
    expect(analyze).toHaveBeenCalledTimes(6);
  });

  it('rejects invalid candidate choices without consuming the previous history', async () => {
    const analyze = personalizedTransport();
    const service = new OpenAIService({ apiKey: 'test', model: 'test', transport: { probe: async () => {}, analyze } });
    const request = { ...input(), difficulty: { kind: 'tempo' as const } };
    const first = await service.analyze(request);
    analyze.mockResolvedValueOnce({ analysis, exercises: [1, 2].map(() => ({ candidateId: 'invented', explanationSentences: ['This exercise develops even finger movement.', 'Play the pattern slowly and evenly.'] })) });
    await expect(service.analyze({ ...request, previousAnalysisId: first.analysisId })).rejects.toMatchObject({ code: 'OPENAI_INVALID_RESPONSE' });
    const next = await service.analyze({ ...request, previousAnalysisId: first.analysisId });
    expect(next.exerciseSets[0]).toEqual(first.exerciseSets[0]);
    expect(next.exerciseSets).toHaveLength(2);
  });
});
