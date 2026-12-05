import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import OpenAI from 'openai';
import { createApp } from '../server/app.js';
import { AppError } from '../server/errors.js';
import {
  AIAnalysisTextSchema,
  AIExerciseNotationSchema,
  AIMeasureAnalysisSchema,
  generateExerciseMusicXml,
  materializeMeasureAnalysis,
  validateAnalysisText,
  validateGeneratedExerciseMusicXml,
} from '../server/exercise-musicxml.js';
import { extractMeasureForAnalysis } from '../server/measure.js';
import { eligibleOctaveMethodIds, getOctaveMethod } from '../server/octave-rules.js';
import { eligibleOctaveMethods, generateOctavePracticeExercise } from '../server/octave-practice.js';
import { assertMusicXml } from '../server/xml.js';
import { rememberExercise } from '../server/exercise-history.js';
import { CZERNY50_METHOD_IDS } from '../server/czerny50-rules.js';
import { eligibleCzerny50Methods, generateCzerny50PracticeExercise } from '../server/czerny50-practice.js';
import { OpenAIService } from '../server/openai.js';
import type { AITransport, AnalysisInput, AnalysisModelSettings } from '../server/openai.js';

const analysisXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Ordered Study</work-title></work>
  <identification><creator type="composer">Test Composer</creator></identification>
  <part-list>
    <score-part id="P1"><part-name>Piano</part-name></score-part>
    <score-part id="P2"><part-name>Optional Instrument</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="0" implicit="yes">
      <attributes>
        <divisions>4</divisions><staves>2</staves>
        <key number="1"><fifths>2</fifths><mode>major</mode></key>
        <key number="2"><fifths>-1</fifths><mode>minor</mode></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef number="1"><sign>G</sign><line>2</line></clef>
        <clef number="2"><sign>F</sign><line>4</line></clef>
      </attributes>
      <note><rest/><duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff></note>
    </measure>
    <measure number="1">
      <attributes>
        <key number="2"><fifths>-3</fifths><mode>minor</mode></key>
        <clef number="2"><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>
      </attributes>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
    </measure>
    <measure number="12A">
      <direction placement="above">
        <direction-type><words font-style="italic" default-x="20">molto energico</words></direction-type>
        <direction-type><dynamics><ff/></dynamics></direction-type>
        <direction-type><wedge type="crescendo" number="1" spread="12"/></direction-type>
        <sound tempo="144" dynamics="105"/>
      </direction>
      <note default-x="101" color="#000000" dynamics="92">
        <pitch><step>C</step><alter>1</alter><octave>5</octave></pitch>
        <duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff>
        <tie type="start"/><notations><articulations><staccato/></articulations><slur type="start" number="1"/></notations>
      </note>
      <note>
        <chord/><pitch><step>E</step><octave>5</octave></pitch>
        <duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff>
      </note>
      <note><rest/><duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff></note>
      <backup><duration>8</duration></backup>
      <note>
        <pitch><step>G</step><octave>2</octave></pitch>
        <duration>8</duration><voice>2</voice><type>half</type><dot/><staff>2</staff>
        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>
        <notations><technical><fingering>5</fingering></technical><ornaments><trill-mark/></ornaments></notations>
      </note>
      <barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward" times="2"/></barline>
    </measure>
  </part>
  <part id="P2">
    <measure number="0"><attributes><divisions>4</divisions></attributes><note><rest/><duration>4</duration></note></measure>
    <measure number="1"><note><rest/><duration>16</duration></note></measure>
    <measure number="12A"><note><rest measure="yes"/><duration>16</duration><voice>1</voice><type>whole</type></note></measure>
  </part>
</score-partwise>`;

const timewiseXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-timewise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <measure number="0" implicit="yes">
    <part id="P1">
      <attributes><divisions>2</divisions><time><beats>3</beats><beat-type>4</beat-type></time></attributes>
      <note><rest/><duration>2</duration><voice>1</voice><type>quarter</type></note>
    </part>
  </measure>
  <measure number="7b">
    <part id="P1">
      <note><pitch><step>A</step><alter>-1</alter><octave>4</octave></pitch><duration>3</duration><voice>1</voice><type>quarter</type><dot/></note>
    </part>
  </measure>
</score-timewise>`;

const octaveApiXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Octave API Study</work-title></work>
  <identification><creator type="composer">Test Composer</creator></identification>
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1"><measure number="8">
    <attributes><divisions>8</divisions><staves>2</staves>
      <time><beats>4</beats><beat-type>4</beat-type></time>
      <clef number="1"><sign>G</sign><line>2</line></clef>
      <clef number="2"><sign>F</sign><line>4</line></clef>
    </attributes>
    <note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>eighth</type><staff>1</staff></note>
    <note><chord/><pitch><step>C</step><octave>6</octave></pitch><duration>4</duration><voice>1</voice><type>eighth</type><staff>1</staff></note>
    <note><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>eighth</type><staff>1</staff></note>
    <note><chord/><pitch><step>D</step><octave>6</octave></pitch><duration>4</duration><voice>1</voice><type>eighth</type><staff>1</staff></note>
    <note><pitch><step>E</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>eighth</type><staff>1</staff></note>
    <note><chord/><pitch><step>E</step><octave>6</octave></pitch><duration>4</duration><voice>1</voice><type>eighth</type><staff>1</staff></note>
  </measure></part>
</score-partwise>`;

const czerny50ApiXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1"><measure number="15">
    <attributes><divisions>4</divisions><key><fifths>-2</fifths><mode>minor</mode></key>
      <time><beats>4</beats><beat-type>4</beat-type></time>
      <staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef>
      <clef number="2"><sign>F</sign><line>4</line></clef>
    </attributes>
    <note><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>16th</type><staff>1</staff></note>
    <note><pitch><step>D</step><alter>-1</alter><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>16th</type><staff>1</staff></note>
    <note><pitch><step>E</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>16th</type><staff>1</staff></note>
    <note><pitch><step>F</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>16th</type><staff>1</staff></note>
    <note><pitch><step>G</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>16th</type><staff>1</staff></note>
    <note><pitch><step>A</step><alter>-1</alter><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>16th</type><staff>1</staff></note>
    <note><pitch><step>B</step><alter>-1</alter><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>16th</type><staff>1</staff></note>
    <note><pitch><step>C</step><octave>6</octave></pitch><duration>1</duration><voice>1</voice><type>16th</type><staff>1</staff></note>
    <backup><duration>8</duration></backup>
    <note><pitch><step>C</step><octave>2</octave></pitch><duration>2</duration><voice>2</voice><type>eighth</type><staff>2</staff></note>
    <note><chord/><pitch><step>C</step><octave>3</octave></pitch><duration>2</duration><voice>2</voice><type>eighth</type><staff>2</staff></note>
    <note><pitch><step>D</step><octave>2</octave></pitch><duration>2</duration><voice>2</voice><type>eighth</type><staff>2</staff></note>
    <note><chord/><pitch><step>D</step><octave>3</octave></pitch><duration>2</duration><voice>2</voice><type>eighth</type><staff>2</staff></note>
    <note><pitch><step>E</step><octave>2</octave></pitch><duration>2</duration><voice>2</voice><type>eighth</type><staff>2</staff></note>
    <note><chord/><pitch><step>E</step><octave>3</octave></pitch><duration>2</duration><voice>2</voice><type>eighth</type><staff>2</staff></note>
  </measure></part>
</score-partwise>`;

const goodAnalysis = {
  analysis: 'The main challenge is balancing the bright upper chord against the sustained bass voice. Practice slowly so both layers stay clear and rhythmically steady.',
  techniqueId: 'general',
  exercises: [
    {
      methodId: 'general-focused-reduction',
      title: 'Blocked Balance',
      explanationSentences: [
        'This reduction isolates balance between the sustained bass and upper chord.',
        'Play each sonority slowly while keeping the upper notes light and relaxed.',
      ],
      transformation: 'blocked-sonorities',
      notation: {
        staves: [
          {
            clef: 'treble',
            events: [
              {
                kind: 'notes',
                duration: 'quarter',
                pitches: [
                  { step: 'C', alter: 1, octave: 5 },
                  { step: 'E', alter: 0, octave: 5 },
                ],
                articulation: 'staccato',
              },
              { kind: 'rest', duration: 'quarter', pitches: [], articulation: 'none' },
            ],
          },
          {
            clef: 'bass',
            events: [
              {
                kind: 'notes',
                duration: 'half',
                pitches: [{ step: 'G', alter: 0, octave: 2 }],
                articulation: 'tenuto',
              },
            ],
          },
        ],
      },
    },
    {
      methodId: 'general-contrasting-variation',
      title: 'Rhythmic Layers',
      explanationSentences: [
        'This loop clarifies the quick upper rhythm against the grounded lower pulse.',
        'Repeat the pattern evenly and increase speed only after five relaxed repetitions.',
      ],
      transformation: 'rhythmic-loop',
      notation: {
        staves: [
          {
            clef: 'treble',
            events: [
              {
                kind: 'notes',
                duration: 'eighth',
                pitches: [{ step: 'C', alter: 1, octave: 5 }],
                articulation: 'accent',
              },
              {
                kind: 'notes',
                duration: 'eighth',
                pitches: [{ step: 'E', alter: 0, octave: 5 }],
                articulation: 'none',
              },
              {
                kind: 'notes',
                duration: 'quarter',
                pitches: [{ step: 'G', alter: 0, octave: 4 }],
                articulation: 'tenuto',
              },
            ],
          },
        ],
      },
    },
  ],
};

function countedSentence(prefix: string, wordCount: number): string {
  return `${Array.from({ length: wordCount }, () => prefix).join(' ')}.`;
}

class FakeTransport implements AITransport {
  probeCalls = 0;
  analyzeCalls = 0;
  inputs: AnalysisInput[] = [];
  lastInput?: AnalysisInput;
  lastSettings?: AnalysisModelSettings;
  probeError?: unknown;
  analysisError?: unknown;
  result: unknown = goodAnalysis;
  resultForInput?: (input: AnalysisInput) => unknown;
  waitForRelease = false;
  private releasePromise?: Promise<void>;
  private releaseOperation?: () => void;

  async probe(): Promise<void> {
    this.probeCalls += 1;
    if (this.probeError) throw this.probeError;
  }

  async analyze(_model: string, input: AnalysisInput, settings: AnalysisModelSettings): Promise<unknown> {
    this.analyzeCalls += 1;
    this.inputs.push(input);
    this.lastInput = input;
    this.lastSettings = settings;
    if (this.analysisError) throw this.analysisError;
    if (this.waitForRelease) {
      this.releasePromise ??= new Promise<void>((resolve) => { this.releaseOperation = resolve; });
      await this.releasePromise;
    }
    return this.resultForInput ? this.resultForInput(input) : this.result;
  }

  release() {
    this.releaseOperation?.();
  }
}

const roots: string[] = [];

async function fixture(transport?: AITransport, configured = true, scoreXml = analysisXml) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'practice-ai-test-'));
  roots.push(root);
  const scoresDirectory = path.join(root, 'scores');
  await mkdir(scoresDirectory, { recursive: true });
  await writeFile(path.join(scoresDirectory, 'Ordered Study.musicxml'), scoreXml);
  const created = createApp({
    scoresDirectory,
    cacheDirectory: path.join(root, 'cache'),
    openAI: {
      apiKey: configured ? 'test-key' : '',
      model: configured ? 'test-model' : '',
      transport,
    },
  });
  const listing = await request(created.app).get('/api/scores').expect(200);
  return { ...created, scoreId: listing.body.scores[0].id as string };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function continuationPlan(methodIds: string[], accidental = 1, duration = 'quarter') {
  return {
    exercises: goodAnalysis.exercises.map((exercise, index) => ({
      ...structuredClone(exercise),
      methodId: methodIds[index % methodIds.length],
      title: index === 0 ? 'Slow Landing Pattern' : 'Light Accent Pattern',
      notation: { staves: [{ clef: 'treble', events: [
        { kind: 'notes', duration, pitches: [{ step: 'C', alter: accidental, octave: 5 }], articulation: index === 0 ? 'none' : 'accent' },
        { kind: 'notes', duration: 'quarter', pitches: [{ step: 'E', alter: 0, octave: 5 }], articulation: 'none' },
      ] }] },
    })),
  };
}

describe('fresh exercises for the same measure', () => {
  function input(xml = analysisXml, scoreFilename = 'Ordered Study.musicxml'): AnalysisInput {
    return {
      scoreId: 'score-one', scoreFilename, scoreTitle: 'Study', composer: null,
      measure: extractMeasureForAnalysis(xml, xml === analysisXml ? 2 : 0),
    };
  }

  function service(transport: FakeTransport) {
    return new OpenAIService({ apiKey: 'test-key', model: 'test-model', transport });
  }

  it('keeps the last unused chromatic drill canonical and excludes it from later AI variations', async () => {
    const xml = octaveApiXml.replaceAll('<step>D</step>', '<step>C</step><alter>1</alter>');
    const method = 'octave-chromatic-key-transitions';
    const transport = new FakeTransport();
    transport.resultForInput = requestInput => {
      if (!requestInput.continuation) {
        requestInput.octavePractice!.selectedMethods = ['octave-separate-finger-lines', 'octave-dotted-rhythm-variations'];
        return { analysis: goodAnalysis.analysis };
      }
      const ids = requestInput.continuation.requiredMethodIds;
      if (ids.includes(method)) {
        const plan = continuationPlan(['octave-separate-finger-lines', method], 1, 'eighth');
        // The prescribed drill adds new chromatic pitches; its AI notation is ignored.
        plan.exercises[1].notation.staves[0].events[1].pitches[0] = { step: 'F', alter: 1, octave: 5 };
        return plan;
      }
      expect(requestInput.continuation.allowedMethodIds).not.toContain(method);
      throw new AppError(502, 'OPENAI_INVALID_RESPONSE', 'End of test');
    };
    const ai = service(transport);
    const source = input(xml);
    let result = await ai.analyze(source);
    // Four original methods qualify for this three-attack jump; the fifth is Exercise seven.
    result = await ai.analyze({ ...source, previousAnalysisId: result.analysisId });
    result = await ai.analyze({ ...source, previousAnalysisId: result.analysisId });
    expect(result.exercises).toHaveLength(2);
    expect(result.exercises[1].title).toContain('Chromatic Octave Key Transitions');
    expect(result.exercises[1].musicXml.match(/<measure\b/g)).toHaveLength(2);
    expect(result.exercises[1].musicXml.match(/<chord\/>/g)).toHaveLength(16);
    await expect(ai.analyze({ ...source, previousAnalysisId: result.analysisId })).rejects.toMatchObject({ code: 'OPENAI_INVALID_RESPONSE' });
  });

  it.each([false, true])('exhausts the expanded No. 49 octave library with a final singleton (personalized=%s)', async personalized => {
    const xml = octaveApiXml.replaceAll('<step>D</step>', '<step>C</step><alter>1</alter>');
    const transport = new FakeTransport();
    const firstMethods = ['octave-separate-finger-lines', 'octave-dotted-rhythm-variations'] as const;
    transport.resultForInput = prepared => {
      expect(prepared.continuation).toBeUndefined();
      if (prepared.ruleChoice) return { analysis: goodAnalysis.analysis, exercises: prepared.ruleChoice.candidates.slice(0, 2).map(c => ({
        candidateId: c.id, explanationSentences: c.exercise.explanationSentences,
      })) };
      prepared.octavePractice!.selectedMethods = [...firstMethods];
      return { analysis: goodAnalysis.analysis };
    };
    const ai = service(transport);
    const source = { ...input(xml, 'Czerny_etude_49.mscz'), ...(personalized ? { difficulty: { kind: 'tempo' as const } } : {}) };
    const first = await ai.analyze(source);
    const context = transport.lastInput!.octavePractice!;
    const methods = eligibleOctaveMethods(context);
    expect(methods).toHaveLength(7);
    expect(first.hasMoreExercises).toBe(true);
    const second = await ai.analyze({ ...source, previousAnalysisId: first.analysisId });
    expect(second.hasMoreExercises).toBe(true);
    const third = await ai.analyze({ ...source, previousAnalysisId: second.analysisId });
    expect(third.hasMoreExercises).toBe(true);
    const last = await ai.analyze({ ...source, previousAnalysisId: third.analysisId });
    expect(last.exerciseSets.map(set => set.exercises.length)).toEqual([2, 2, 2, 1]);
    const expected = methods.map(method => generateOctavePracticeExercise(method, source.measure, context).musicXml);
    expect(last.exerciseSets.flatMap(set => set.exercises.map(e => e.musicXml)).sort()).toEqual(expected.sort());
    expect(third.exercises[0].title).toContain('Chromatic Octave Key Transitions');
    expect(last.exercises[0].title).toContain('Legato and Staccato Octaves');
    expect(last.hasMoreExercises).toBe(false);
    expect(await ai.analyze({ ...source, previousAnalysisId: last.analysisId })).toEqual(last);
    expect(transport.analyzeCalls).toBe(personalized ? 4 : 1);
  });

  it('returns a fresh pair, preserves feedback, and replays a continuation without another AI call', async () => {
    const transport = new FakeTransport();
    const ai = service(transport);
    const source = input();
    const first = await ai.analyze(source);
    transport.result = continuationPlan(['general-focused-reduction', 'general-contrasting-variation']);
    const next = await ai.analyze({ ...source, previousAnalysisId: first.analysisId });
    expect(next.analysis).toBe(first.analysis);
    expect(next.exercises).toHaveLength(2);
    expect(next.analysisId).not.toBe(first.analysisId);
    expect(transport.lastInput?.continuation).toMatchObject({ variations: true, requiredMethodIds: [] });
    const fingerprints = [...first.exercises, ...next.exercises].map((exercise) => rememberExercise(exercise, '').fingerprint);
    expect(new Set(fingerprints).size).toBe(4);
    expect(await ai.analyze({ ...source, previousAnalysisId: first.analysisId })).toEqual(next);
    expect(transport.analyzeCalls).toBe(2);
  });

  it('rejects renamed repeats, retries once, and leaves history available after failure', async () => {
    const transport = new FakeTransport();
    const original = continuationPlan(['general-focused-reduction', 'general-contrasting-variation']);
    transport.result = { ...goodAnalysis, exercises: original.exercises };
    const ai = service(transport);
    const source = input();
    const first = await ai.analyze(source);
    const renamed = structuredClone(original);
    renamed.exercises[0].title = 'A Different Name';
    renamed.exercises[1].title = 'Another New Name';
    transport.result = renamed;
    await expect(ai.analyze({ ...source, previousAnalysisId: first.analysisId })).rejects.toMatchObject({ code: 'EXERCISES_REPEATED' });
    expect(transport.analyzeCalls).toBe(3);
    transport.result = continuationPlan(['general-focused-reduction', 'general-contrasting-variation'], 1, 'eighth');
    const next = await ai.analyze({ ...source, previousAnalysisId: first.analysisId });
    expect(next.exercises).toHaveLength(2);
    expect(next.analysis).toBe(first.analysis);
  });

  it('coalesces simultaneous requests for the same next pair', async () => {
    const transport = new FakeTransport();
    const ai = service(transport);
    const source = input();
    const first = await ai.analyze(source);
    transport.result = continuationPlan(['general-focused-reduction', 'general-contrasting-variation']);
    transport.waitForRelease = true;
    const nextInput = { ...source, previousAnalysisId: first.analysisId };
    const pending = [ai.analyze(nextInput), ai.analyze(nextInput)];
    transport.release();
    const [one, two] = await Promise.all(pending);
    expect(one).toEqual(two);
    expect(transport.analyzeCalls).toBe(2);
  });

  it('corrects duplicate musical patterns during the initial analysis too', async () => {
    const transport = new FakeTransport();
    const duplicated = structuredClone(goodAnalysis);
    duplicated.exercises[1].notation = structuredClone(duplicated.exercises[0].notation);
    transport.resultForInput = (requestInput) => requestInput.generationFeedback ? goodAnalysis : duplicated;
    const result = await service(transport).analyze(input());
    expect(transport.analyzeCalls).toBe(2);
    expect(transport.lastInput?.generationFeedback).toMatch(/same musical pattern/);
    expect(result.exerciseSets).toHaveLength(1);
  });

  it('accepts two new accent placements using the same exhausted method and transformation', async () => {
    const transport = new FakeTransport();
    const ai = service(transport);
    const source = input();
    const first = await ai.analyze(source);
    const plan = continuationPlan(['general-contrasting-variation']);
    plan.exercises.forEach((exercise, index) => {
      exercise.transformation = 'rhythmic-loop';
      exercise.notation.staves[0].events.forEach((event, noteIndex) => {
        event.articulation = noteIndex === index ? 'accent' : 'none';
      });
    });
    transport.result = plan;
    const second = await ai.analyze({ ...source, previousAnalysisId: first.analysisId });
    expect(second.exerciseSets).toHaveLength(2);
    expect(transport.lastInput?.continuation?.requiredMethodIds).toEqual([]);
    expect(second.exercises[0].musicXml).not.toBe(second.exercises[1].musicXml);
  });

  it('rejects history from a different score or measure and unknown history', async () => {
    const transport = new FakeTransport();
    const ai = service(transport);
    const source = input();
    const first = await ai.analyze(source);
    for (const changed of [
      { ...source, scoreId: 'another-score', previousAnalysisId: first.analysisId },
      { ...source, measure: { ...source.measure, index: 1 }, previousAnalysisId: first.analysisId },
      { ...source, previousAnalysisId: '00000000-0000-0000-0000-000000000000' },
    ]) {
      await expect(ai.analyze(changed)).rejects.toMatchObject({ code: 'ANALYSIS_EXPIRED' });
    }
    expect(transport.analyzeCalls).toBe(1);
  });

  it('uses every applicable octave method before generating rule-based variations', async () => {
    const transport = new FakeTransport();
    transport.result = { analysis: 'These octaves can feel hard to move evenly. Both notes need to land together as your hand changes position.' };
    const ai = service(transport);
    const source = input(octaveApiXml);
    let result = await ai.analyze(source);
    const context = transport.lastInput!.octavePractice!;
    const methods = eligibleOctaveMethods(context);
    const allExercises = [...result.exercises];
    const referencePairs = Math.floor(methods.length / 2);
    for (let pair = 1; pair < referencePairs; pair += 1) {
      result = await ai.analyze({ ...source, previousAnalysisId: result.analysisId });
      allExercises.push(...result.exercises);
      expect(transport.analyzeCalls).toBe(1);
    }
    transport.resultForInput = ({ continuation }) => {
      const required = continuation!.requiredMethodIds;
      // Exercise the final unused method in the second slot of an odd-sized pool.
      const ids = required.length === 1
        ? [methods.find((id) => id !== required[0])!, required[0]] : [...methods];
      return continuationPlan(ids, 0, 'eighth');
    };
    result = await ai.analyze({ ...source, previousAnalysisId: result.analysisId });
    allExercises.push(...result.exercises);
    expect(transport.analyzeCalls).toBe(2);
    expect(transport.lastInput?.continuation?.variations).toBe(true);
    expect(new Set(allExercises.map((exercise) => rememberExercise(exercise, '').fingerprint)).size).toBe(allExercises.length);
  });

  it.each([false, true])('uses all No. 50 presets from the retained passage and stops after the last one (personalized=%s)', async personalized => {
    const transport = new FakeTransport();
    transport.result = { analysis: 'The quick notes can become uneven as your fingers change position. Keeping each note clear takes careful timing.', passageId: 'czerny50-passage-1', methodIds: CZERNY50_METHOD_IDS.slice(0, 2) };
    const ai = service(transport);
    const source = { ...input(czerny50ApiXml, 'Czerny_etude_50.mscz'), ...(personalized ? { difficulty: { kind: 'fingering' as const } } : {}) };
    if (personalized) transport.resultForInput = prepared => {
      const candidates = prepared.ruleChoice!.candidates.filter(c => c.passageId === 'czerny50-passage-1');
      return { analysis: goodAnalysis.analysis, exercises: candidates.slice(0, 2).map(c => ({
        candidateId: c.id, explanationSentences: c.exercise.explanationSentences,
      })) };
    };
    let result = await ai.analyze(source);
    const allExercises = [...result.exercises];
    for (let pair = 0; pair < 2; pair += 1) {
      result = await ai.analyze({ ...source, previousAnalysisId: result.analysisId });
      allExercises.push(...result.exercises);
    }
    expect(transport.analyzeCalls).toBe(personalized ? 3 : 1);
    result = await ai.analyze({ ...source, previousAnalysisId: result.analysisId });
    allExercises.push(...result.exercises);
    expect(transport.analyzeCalls).toBe(personalized ? 4 : 1);
    expect(result.exercises.map(exercise => exercise.title)).toEqual([
      'Exercise 7: Four-Note Groups with Rests', 'Exercise 8: Gradually Expanding Note Groups',
    ]);
    expect(new Set(allExercises.map((exercise) => rememberExercise(exercise, '').fingerprint)).size).toBe(8);
    const context = transport.lastInput!.czerny50Practice!;
    const passage = context.passages.find(p => p.id === 'czerny50-passage-1')!;
    const expected = eligibleCzerny50Methods(passage, source.measure).map(method => generateCzerny50PracticeExercise(method, passage, source.measure).musicXml);
    while (allExercises.length < expected.length) {
      expect(result.hasMoreExercises).toBe(true);
      result = await ai.analyze({ ...source, previousAnalysisId: result.analysisId });
      expect(result.exercises).toHaveLength(Math.min(2, expected.length - allExercises.length));
      allExercises.push(...result.exercises);
    }
    expect(allExercises.map(e => e.musicXml).sort()).toEqual(expected.sort());
    expect(result.exercises).toHaveLength(1);
    expect(result.hasMoreExercises).toBe(false);
    expect(await ai.analyze({ ...source, previousAnalysisId: result.analysisId })).toEqual(result);
    expect(transport.analyzeCalls).toBe(personalized ? result.exerciseSets.length : 1);
  });

  it.each(['Czerny_etude_49.mscz', 'Czerny_etude_50.mscz'])('finishes a guided pair with no matching study passage in %s', async filename => {
    const transport = new FakeTransport();
    const ai = service(transport);
    const source = input(analysisXml, filename);
    const first = await ai.analyze(source);
    expect(transport.lastInput!.octavePractice).toBeNull();
    expect(transport.lastInput!.czerny50Practice).toBeNull();
    expect(first.hasMoreExercises).toBe(false);
    expect(first.exerciseSets).toHaveLength(1);
    expect(await ai.analyze({ ...source, previousAnalysisId: first.analysisId })).toEqual(first);
    expect(transport.analyzeCalls).toBe(1);
  });

  it('validates the API continuation reference and returns the new analysis identifier', async () => {
    const transport = new FakeTransport();
    const { app, scoreId } = await fixture(transport);
    const url = `/api/scores/${scoreId}/measures/2/analyze`;
    const first = await request(app).post(url).send({}).expect(200);
    expect(first.body.analysis.hasMoreExercises).toBe(true);
    expect(first.body.analysis.analysisId).toMatch(/^[a-f0-9-]{36}$/);
    await request(app).post(url).send({ previousAnalysisId: 7 }).expect(400);
    transport.result = continuationPlan(['general-focused-reduction', 'general-contrasting-variation']);
    const next = await request(app).post(url).send({ previousAnalysisId: first.body.analysis.analysisId }).expect(200);
    expect(next.body.analysis.measure).toEqual(first.body.analysis.measure);
    expect(next.body.analysis.analysis).toBe(first.body.analysis.analysis);
    expect(next.body.analysis.exercises).not.toEqual(first.body.analysis.exercises);
  });
});

const selectionXml = `<?xml version="1.0"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="0" implicit="yes">
      <attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>2</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>quarter</type></note>
      <note><pitch><step>E</step><octave>5</octave></pitch><duration>4</duration><type>quarter</type></note>
    </measure>
    <measure number="12A">
      <attributes><key><fifths>1</fifths></key></attributes>
      <note><pitch><step>F</step><alter>1</alter><octave>5</octave></pitch><duration>4</duration><type>quarter</type></note>
      <note><pitch><step>A</step><octave>5</octave></pitch><duration>4</duration><type>quarter</type></note>
    </measure>
  </part>
</score-partwise>`;

describe('selection analysis and exercise sets', () => {
  function pairPlan(duration = 'quarter') {
    const plan = continuationPlan(['scale-short-groups', 'scale-rhythm-variants'], 0, duration);
    plan.exercises[1].notation.staves[0].events[0].pitches = [{ step: 'F', alter: 1, octave: 5 }];
    plan.exercises[1].notation.staves[0].events[1].pitches = [{ step: 'A', alter: 0, octave: 5 }];
    return plan;
  }

  it('analyzes both measures with their boundaries and contexts, and appends sets of two', async () => {
    const transport = new FakeTransport();
    transport.result = { ...goodAnalysis, techniqueId: 'scales-chromatic-runs', ...pairPlan() };
    const { app, scoreId } = await fixture(transport, true, selectionXml);
    const url = `/api/scores/${scoreId}/measures/0/analyze`;
    const first = await request(app).post(url).send({ measureIndices: [0, 1] }).expect(200);
    expect(first.body.analysis.measures).toEqual([{ index: 0, label: '0' }, { index: 1, label: '12A' }]);
    expect(transport.lastInput?.measures).toEqual([
      extractMeasureForAnalysis(selectionXml, 0), extractMeasureForAnalysis(selectionXml, 1),
    ]);
    expect(transport.lastInput?.measure.parts).toHaveLength(2);
    expect(first.body.analysis.exerciseSets).toHaveLength(1);
    expect(first.body.analysis.exerciseSets[0].exercises).toEqual(first.body.analysis.exercises);
    for (const exercise of first.body.analysis.exercises) expect(() => assertMusicXml(exercise.musicXml)).not.toThrow();

    transport.result = pairPlan('eighth');
    const body = { measureIndices: [0, 1], previousAnalysisId: first.body.analysis.analysisId };
    const second = await request(app).post(url).send(body).expect(200);
    expect(second.body.analysis.exerciseSets).toHaveLength(2);
    expect(second.body.analysis.exerciseSets[0]).toEqual(first.body.analysis.exerciseSets[0]);
    expect(second.body.analysis.exerciseSets[1].exercises).toEqual(second.body.analysis.exercises);
    expect(second.body.analysis.analysis).toBe(first.body.analysis.analysis);
    const replay = await request(app).post(url).send(body).expect(200);
    expect(replay.body.analysis.exerciseSets).toEqual(second.body.analysis.exerciseSets);
    expect(transport.analyzeCalls).toBe(2);
  });

  it.each([[], [0, 2], [0, 1, 2], [0, 0], [1, 0], [-1], [0.5], ['0'], [1]])('rejects invalid selection %j before AI is called', async (...indices) => {
    const transport = new FakeTransport();
    const { app, scoreId } = await fixture(transport, true, selectionXml);
    await request(app).post(`/api/scores/${scoreId}/measures/0/analyze`).send({ measureIndices: indices }).expect(400);
    expect(transport.analyzeCalls).toBe(0);
  });

  it('rejects a range past the end of the score and history from a different selection', async () => {
    const transport = new FakeTransport();
    transport.result = { ...goodAnalysis, techniqueId: 'scales-chromatic-runs', ...pairPlan() };
    const { app, scoreId } = await fixture(transport, true, selectionXml);
    const url = `/api/scores/${scoreId}/measures/0/analyze`;
    const first = await request(app).post(url).send({ measureIndices: [0, 1] }).expect(200);
    await request(app).post(url).send({ measureIndices: [0], previousAnalysisId: first.body.analysis.analysisId }).expect(409);
    await request(app).post(`/api/scores/${scoreId}/measures/1/analyze`).send({ measureIndices: [1, 2] }).expect(404);
    expect(transport.analyzeCalls).toBe(1);
  });

  it('starts fresh when returning to a selection with a new generation session', async () => {
    const transport = new FakeTransport();
    transport.result = { ...goodAnalysis, techniqueId: 'scales-chromatic-runs', ...pairPlan() };
    const { app, scoreId } = await fixture(transport, true, selectionXml);
    const url = `/api/scores/${scoreId}/measures/0/analyze`;
    const generationSessionId = '00000000-0000-0000-0000-000000000001';
    const first = await request(app).post(url).send({ measureIndices: [0, 1], generationSessionId }).expect(200);
    transport.result = pairPlan('eighth');
    await request(app).post(url).send({ measureIndices: [0, 1], generationSessionId, previousAnalysisId: first.body.analysis.analysisId }).expect(200);
    transport.result = { ...goodAnalysis, techniqueId: 'scales-chromatic-runs', ...pairPlan() };
    const newSession = '00000000-0000-0000-0000-000000000002';
    await request(app).post(url).send({ measureIndices: [0, 1], generationSessionId: newSession, previousAnalysisId: first.body.analysis.analysisId }).expect(409);
    const fresh = await request(app).post(url).send({ measureIndices: [0, 1], generationSessionId: newSession }).expect(200);
    expect(fresh.body.analysis.exerciseSets).toHaveLength(1);
    expect(fresh.body.analysis.analysisId).not.toBe(first.body.analysis.analysisId);
    expect(fresh.body.analysis.exercises).toEqual(first.body.analysis.exercises);
  });
});

describe('concise AI analysis text', () => {
  it('accepts two or three complete sentences and normalizes whitespace', () => {
    expect(validateAnalysisText('The passage needs even control.\nPractice slowly with a relaxed hand.')).toBe(
      'The passage needs even control. Practice slowly with a relaxed hand.',
    );
    expect(AIAnalysisTextSchema.safeParse(
      'The rhythm is uneven. Practice slowly in short groups. Join the groups only when they feel secure.',
    ).success).toBe(true);
  });

  it('accepts exactly sixty words but rejects sixty-one', () => {
    const sixtyWords = `${countedSentence('First', 30)} ${countedSentence('Second', 30)}`;
    const sixtyOneWords = `${countedSentence('First', 30)} ${countedSentence('Second', 31)}`;
    expect(AIAnalysisTextSchema.safeParse(sixtyWords).success).toBe(true);
    expect(AIAnalysisTextSchema.safeParse(sixtyOneWords).success).toBe(false);
  });

  it.each([
    ['one sentence', 'Practice this passage slowly.'],
    ['four sentences', 'The rhythm is uneven. Practice slowly. Stay relaxed. Then restore the tempo.'],
    ['an unfinished final sentence', 'The rhythm is uneven. Practice slowly without a final stop'],
    ['blank text', '   '],
  ])('rejects %s', (_caseName, analysis) => {
    expect(AIAnalysisTextSchema.safeParse(analysis).success).toBe(false);
  });
});

describe('MusicXML measure extraction', () => {
  it('preserves optional part and measure metadata and omits it when absent', () => {
    const xml = analysisXml
      .replace('<part-name>Piano</part-name>', '<part-name>Piano</part-name><part-abbreviation>Pno.</part-abbreviation>')
      .replace('<measure number="12A">', '<measure number="12A" implicit="yes" non-controlling="yes">');
    const [piano, optionalInstrument] = extractMeasureForAnalysis(xml, 2).parts;
    expect(piano).toMatchObject({
      id: 'P1', name: 'Piano', abbreviation: 'Pno.', measureNumber: '12A', implicit: true, nonControlling: true,
    });
    for (const key of ['abbreviation', 'implicit', 'nonControlling']) {
      expect(optionalInstrument).not.toHaveProperty(key);
    }
  });

  it('preserves timeline order, all parts and inherited multi-staff context', () => {
    const measure = extractMeasureForAnalysis(analysisXml, 2, 'printed label may differ');
    expect(measure).toMatchObject({ index: 2, label: '12A', scoreFormat: 'partwise' });
    expect(measure.parts).toHaveLength(2);

    const piano = measure.parts[0];
    expect(piano.startingContext).toMatchObject({ divisions: 4, staves: 2 });
    expect(piano.startingContext.clefs).toEqual(expect.arrayContaining([
      expect.objectContaining({ staff: 1, sign: 'G', line: 2 }),
      expect.objectContaining({ staff: 2, sign: 'G', octaveChange: -1 }),
    ]));
    expect(piano.startingContext.keys).toEqual(expect.arrayContaining([
      expect.objectContaining({ staff: 1, fifths: 2 }),
      expect.objectContaining({ staff: 2, fifths: -3 }),
    ]));

    expect(piano.events.map((event) => event.kind)).toEqual([
      'direction', 'note', 'note', 'note', 'backup', 'note', 'barline',
    ]);
    const notes = piano.events.filter((event) => event.kind === 'note');
    expect(notes).toEqual(expect.arrayContaining([
      expect.objectContaining({ onsetQuarterNotes: 0, voice: '1', staff: 1, pitch: { step: 'C', alter: 1, octave: 5 } }),
      expect.objectContaining({ onsetQuarterNotes: 0, chord: true, pitch: { step: 'E', octave: 5 } }),
      expect.objectContaining({ onsetQuarterNotes: 1, rest: expect.any(Object) }),
      expect.objectContaining({ onsetQuarterNotes: 0, durationQuarterNotes: 2, voice: '2', staff: 2 }),
    ]));
    const serialized = JSON.stringify(measure);
    expect(serialized).toContain('molto energico');
    expect(serialized).toContain('"name":"ff"');
    expect(serialized).not.toContain('default-x');
    expect(serialized).not.toContain('#000000');
  });

  it('rejects out-of-range indices instead of guessing from a printed label', () => {
    expect(() => extractMeasureForAnalysis(analysisXml, 99, '12A')).toThrow(/not present/i);
  });

  it('extracts score-timewise measures with inherited rhythmic context', () => {
    const measure = extractMeasureForAnalysis(timewiseXml, 1);
    expect(measure).toMatchObject({ index: 1, label: '7b', scoreFormat: 'timewise' });
    expect(measure.parts[0]).toMatchObject({
      name: 'Piano',
      startingContext: { divisions: 2, times: [{ beats: ['3'], beatTypes: ['4'] }] },
      events: [expect.objectContaining({
        kind: 'note',
        onsetQuarterNotes: 0,
        durationQuarterNotes: 1.5,
        dots: 1,
        pitch: { step: 'A', alter: -1, octave: 4 },
      })],
    });
  });
});

describe('OpenAI server API', () => {
  it('reports configuration, performs a live test through the transport and analyzes canonical score data', async () => {
    const transport = new FakeTransport();
    const { app, scoreId } = await fixture(transport);

    const initial = await request(app).get('/api/ai/status').expect(200);
    expect(initial.body).toMatchObject({
      status: 'not_verified',
      model: 'test-model',
      reasoningEffort: 'medium',
    });
    const tested = await request(app).post('/api/ai/test').expect(200);
    expect(tested.body.status).toBe('connected');
    expect(transport.probeCalls).toBe(1);

    const response = await request(app)
      .post(`/api/scores/${scoreId}/measures/2/analyze`)
      .send({ requestId: 'request-123', measureLabel: 'totally untrusted display label' })
      .expect(200);
    expect(response.body).toMatchObject({
      requestId: 'request-123',
      analysis: {
        scoreId,
        scoreTitle: 'Ordered Study',
        composer: 'Test Composer',
        measure: { index: 2, label: '12A' },
        analysis: goodAnalysis.analysis,
        model: 'test-model',
        reasoningEffort: 'medium',
      },
    });
    expect(response.body.analysis.exercises).toHaveLength(2);
    expect(response.body.analysis.exercises.map((exercise: Record<string, unknown>) => ({
      title: exercise.title,
      explanationSentences: exercise.explanationSentences,
    }))).toEqual(goodAnalysis.exercises.map(({ title, explanationSentences }) => ({
      title,
      explanationSentences,
    })));
    for (const exercise of response.body.analysis.exercises) {
      expect(exercise.musicXml).toContain('<score-partwise version="4.0">');
      expect(exercise).not.toHaveProperty('notation');
      expect(exercise).not.toHaveProperty('transformation');
      assertMusicXml(exercise.musicXml);
    }
    const firstGenerated = extractMeasureForAnalysis(response.body.analysis.exercises[0].musicXml, 0);
    expect(firstGenerated.parts[0].events.filter((event) => event.kind === 'note')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ staff: 1, onsetQuarterNotes: 0, pitch: { step: 'C', alter: 1, octave: 5 } }),
        expect.objectContaining({ staff: 1, onsetQuarterNotes: 0, chord: true, pitch: { step: 'E', octave: 5 } }),
        expect.objectContaining({ staff: 2, onsetQuarterNotes: 0, pitch: { step: 'G', octave: 2 } }),
      ]),
    );
    expect(response.body.analysis.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(transport.lastInput?.measure.label).toBe('12A');
    expect(transport.lastInput?.scoreFilename).toBe('Ordered Study.musicxml');
    expect(transport.lastInput?.practiceGuide).toEqual({
      rulesVersion: 4,
      ruleSetId: 'expanded-piano-practice-guide',
    });
    expect(transport.lastInput?.czerny50Practice).toBeNull();
    expect(transport.lastSettings).toEqual({ reasoningEffort: 'medium' });
  });

  it('accepts an AI-selected expanded-guide technique and validates its two method identifiers', async () => {
    const transport = new FakeTransport();
    const guidedScale = {
      ...structuredClone(goodAnalysis),
      techniqueId: 'scales-chromatic-runs',
      exercises: [
        { ...structuredClone(goodAnalysis.exercises[0]), methodId: 'scale-short-groups' },
        { ...structuredClone(goodAnalysis.exercises[1]), methodId: 'scale-rhythm-variants' },
      ],
    };
    guidedScale.exercises[1].notation.staves[0].events[2].pitches[0] = {
      step: 'G',
      alter: 0,
      octave: 2,
    };
    transport.result = guidedScale;
    const { app, scoreId } = await fixture(transport);
    const response = await request(app)
      .post(`/api/scores/${scoreId}/measures/2/analyze`)
      .send({ requestId: 'guided-scale-request' })
      .expect(200);
    expect(response.body.analysis.exercises).toHaveLength(2);
    expect(response.body.analysis.exercises[0].musicXml).toContain('<score-partwise version="4.0">');
    expect(response.body.analysis.exercises[1].musicXml).toContain('<score-partwise version="4.0">');

    const wrongMethodTransport = new FakeTransport();
    wrongMethodTransport.result = {
      ...structuredClone(goodAnalysis),
      techniqueId: 'chord-jumps',
      exercises: [
        { ...structuredClone(goodAnalysis.exercises[0]), methodId: 'scale-short-groups' },
        { ...structuredClone(goodAnalysis.exercises[1]), methodId: 'chord-lower-group-targets' },
      ],
    };
    const wrongFixture = await fixture(wrongMethodTransport);
    const rejected = await request(wrongFixture.app)
      .post(`/api/scores/${wrongFixture.scoreId}/measures/2/analyze`)
      .send({})
      .expect(502);
    expect(rejected.body.error.code).toBe('OPENAI_INVALID_RESPONSE');
    expect(rejected.body).not.toHaveProperty('analysis');
  });

  it('returns Not Configured without constructing or calling an AI transport', async () => {
    const transport = new FakeTransport();
    const { app, scoreId } = await fixture(transport, false);
    const status = await request(app).get('/api/ai/status').expect(200);
    expect(status.body).toMatchObject({ status: 'not_configured', model: null });
    await request(app).post('/api/ai/test').expect(200).expect(({ body }) => {
      expect(body.status).toBe('not_configured');
    });
    const failed = await request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({}).expect(503);
    expect(failed.body.error.code).toBe('OPENAI_NOT_CONFIGURED');
    expect(transport.probeCalls).toBe(0);
    expect(transport.analyzeCalls).toBe(0);
  });

  it('treats either missing server setting as unconfigured and never reports unverified settings as connected', () => {
    expect(new OpenAIService({ apiKey: 'test-key', model: '' }).status().status).toBe('not_configured');
    expect(new OpenAIService({ apiKey: '', model: 'test-model' }).status().status).toBe('not_configured');
    expect(new OpenAIService({ apiKey: 'test-key', model: 'test-model' }).status()).toMatchObject({
      status: 'not_verified',
      model: 'test-model',
      reasoningEffort: 'medium',
    });
  });

  it('uses the loaded octave rules and backend notation generator for detected octave passages', async () => {
    const transport = new FakeTransport();
    transport.result = {
      analysis: 'The main challenge is a continuous stepwise octave run with aligned right hand landings. Practice slowly with a free wrist, then increase speed only when every octave feels secure.',
    };
    const { app, scoreId } = await fixture(transport, true, octaveApiXml);
    const response = await request(app)
      .post(`/api/scores/${scoreId}/measures/0/analyze`)
      .send({ requestId: 'octave-request' })
      .expect(200);
    expect(transport.lastInput?.octavePractice).toMatchObject({
      rulesVersion: 6,
      pattern: 'runs',
      affectedHands: ['right'],
    });
    const selectedMethods = transport.lastInput?.octavePractice?.selectedMethods;
    expect(selectedMethods).toHaveLength(2);
    expect(new Set(selectedMethods).size).toBe(2);
    expect(eligibleOctaveMethodIds('runs', 3)).toEqual(expect.arrayContaining(selectedMethods!));
    expect(transport.lastInput?.practiceGuide).toEqual({
      rulesVersion: 4,
      ruleSetId: 'expanded-piano-practice-guide',
    });
    expect(response.body.analysis.analysis).toContain('continuous stepwise octave run');
    expect(response.body.analysis.exercises).toHaveLength(2);
    expect(response.body.analysis.exercises.map((exercise: Record<string, unknown>) => exercise.title)).toEqual(
      selectedMethods?.map((methodId) => `Right Hand ${getOctaveMethod(methodId).title}`),
    );
    for (const exercise of response.body.analysis.exercises) {
      expect(exercise.explanationSentences).toHaveLength(2);
      expect(exercise.musicXml).toContain('<score-partwise version="4.0">');
      expect(exercise.musicXml).not.toMatch(/<!DOCTYPE|<!ENTITY/i);
      assertMusicXml(exercise.musicXml);
    }
  });

  it('varies eligible octave exercise pairs across sequential generations', async () => {
    const transport = new FakeTransport();
    transport.result = {
      analysis: 'The main challenge is keeping the octave run even and relaxed. Practice slowly, then raise the tempo only after every landing feels secure.',
    };
    const service = new OpenAIService({ apiKey: 'test-key', model: 'test-model', transport });
    const input = {
      scoreId: 'octave-variety-score',
      scoreFilename: 'Octave Study.musicxml',
      scoreTitle: 'Octave Study',
      composer: 'Test Composer',
      measure: extractMeasureForAnalysis(octaveApiXml, 0),
    };

    const first = await service.analyze(input);
    const second = await service.analyze(input);
    const selectedPairs = transport.inputs.map((analysisInput) => (
      analysisInput.octavePractice?.selectedMethods.join('|')
    ));

    expect(transport.analyzeCalls).toBe(2);
    expect(selectedPairs).toHaveLength(2);
    expect(selectedPairs[0]).toBeTruthy();
    expect(selectedPairs[1]).toBeTruthy();
    expect(selectedPairs[1]).not.toBe(selectedPairs[0]);
    expect(second.exercises.map((exercise) => exercise.title))
      .not.toEqual(first.exercises.map((exercise) => exercise.title));
  });

  it('coalesces concurrent octave requests before choosing a random exercise pair', async () => {
    const transport = new FakeTransport();
    transport.waitForRelease = true;
    transport.result = {
      analysis: 'The main challenge is coordinating the octave run without tension. Practice slowly with a free wrist and keep every landing balanced.',
    };
    const service = new OpenAIService({ apiKey: 'test-key', model: 'test-model', transport });
    const input = {
      scoreId: 'octave-duplicate-score',
      scoreFilename: 'Octave Study.musicxml',
      scoreTitle: 'Octave Study',
      composer: 'Test Composer',
      measure: extractMeasureForAnalysis(octaveApiXml, 0),
    };

    const first = service.analyze(input);
    const second = service.analyze(input);
    for (let attempt = 0; attempt < 50 && transport.analyzeCalls === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(transport.analyzeCalls).toBe(1);
    expect(transport.inputs).toHaveLength(1);
    transport.release();

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult).toEqual(secondResult);
    expect(transport.analyzeCalls).toBe(1);
  });

  it('uses the Czerny No. 50 reference for its eight-note line even over octave accompaniment', async () => {
    const transport = new FakeTransport();
    transport.result = {
      analysis: 'The main challenge is keeping the right hand even across eight fast notes. Practice in clear rhythmic groups with relaxed fingers before restoring the written rhythm.',
      passageId: 'czerny50-passage-1',
      methodIds: ['dotted-rhythmic-pairs', 'four-fast-four-slow'],
    };
    const service = new OpenAIService({
      apiKey: 'test-key',
      model: 'test-model',
      transport,
    });
    const measure = extractMeasureForAnalysis(czerny50ApiXml, 0);
    const result = await service.analyze({
      scoreId: 'czerny-50-id',
      scoreFilename: 'Czerny_etude_50.mscz',
      scoreTitle: 'Czerny Étude No. 50',
      composer: 'Carl Czerny',
      measure,
    });

    expect(transport.lastInput?.octavePractice).toBeNull();
    expect(transport.lastInput?.czerny50Practice).toMatchObject({
      rulesVersion: 1,
      scoreFilename: 'Czerny_etude_50.mscz',
      passages: [expect.objectContaining({
        id: 'czerny50-passage-1',
        hand: 'right',
        sourceStaff: 1,
        voice: '1',
      })],
    });
    expect(result.exercises.map((exercise) => exercise.title)).toEqual([
      'Right Hand - Dotted Rhythmic Pairs',
      'Right Hand - Four Fast Notes and Four Slow Notes',
    ]);
    for (const exercise of result.exercises) {
      expect(exercise.explanationSentences).toHaveLength(2);
      expect(exercise.musicXml.match(/<measure\b/g)).toHaveLength(2);
      assertMusicXml(exercise.musicXml);
    }
    const generatedPitches = extractMeasureForAnalysis(result.exercises[0].musicXml, 0)
      .parts[0].events
      .filter((event) => event.kind === 'note')
      .map((event) => event.pitch);
    expect(generatedPitches).toEqual([
      { step: 'C', alter: 0, octave: 5 },
      { step: 'D', alter: -1, octave: 5 },
      { step: 'E', alter: 0, octave: 5 },
      { step: 'F', alter: 0, octave: 5 },
      { step: 'G', alter: 0, octave: 5 },
      { step: 'A', alter: -1, octave: 5 },
      { step: 'B', alter: -1, octave: 5 },
      { step: 'C', alter: 0, octave: 6 },
    ]);
  });

  it('falls back to the octave-specific rules for an octave-only passage in Czerny No. 50', async () => {
    const transport = new FakeTransport();
    transport.result = {
      analysis: 'The main challenge is landing each right hand octave evenly without tension. Practice slowly with a free wrist, then increase speed only when every landing feels secure.',
    };
    const service = new OpenAIService({
      apiKey: 'test-key',
      model: 'test-model',
      transport,
    });
    await service.analyze({
      scoreId: 'czerny-50-octaves',
      scoreFilename: 'Czerny_etude_50.mscz',
      scoreTitle: 'Czerny Étude No. 50',
      composer: 'Carl Czerny',
      measure: extractMeasureForAnalysis(octaveApiXml, 0),
    });

    expect(transport.lastInput?.octavePractice).not.toBeNull();
    expect(transport.lastInput?.czerny50Practice).toBeNull();
  });

  it('coalesces simultaneous duplicate analysis requests into one OpenAI call', async () => {
    const transport = new FakeTransport();
    transport.waitForRelease = true;
    const { app, scoreId } = await fixture(transport);
    const first = request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({ requestId: 'first' });
    const second = request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({ requestId: 'second' });
    const firstPromise = first.then((response) => response);
    const secondPromise = second.then((response) => response);

    for (let attempt = 0; attempt < 50 && transport.analyzeCalls === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(transport.analyzeCalls).toBe(1);
    // Give the second HTTP request time to enter the shared in-flight operation
    // before releasing the deliberately blocked transport.
    await new Promise((resolve) => setTimeout(resolve, 30));
    transport.release();
    const [firstResponse, secondResponse] = await Promise.all([firstPromise, secondPromise]);
    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);
    expect(firstResponse.body.requestId).toBe('first');
    expect(secondResponse.body.requestId).toBe('second');
    expect(transport.analyzeCalls).toBe(1);
  });

  it('rejects malformed model output instead of returning fewer than two exercises', async () => {
    const transport = new FakeTransport();
    transport.result = { ...goodAnalysis, exercises: goodAnalysis.exercises.slice(0, 1) };
    const { app, scoreId } = await fixture(transport);
    const response = await request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({}).expect(502);
    expect(response.body.error.code).toBe('OPENAI_INVALID_RESPONSE');
  });

  it('rejects an analysis that is not two or three concise sentences', async () => {
    const transport = new FakeTransport();
    transport.result = { ...structuredClone(goodAnalysis), analysis: 'This is only one sentence.' };
    const { app, scoreId } = await fixture(transport);
    const response = await request(app)
      .post(`/api/scores/${scoreId}/measures/2/analyze`)
      .send({})
      .expect(502);
    expect(response.body.error.code).toBe('OPENAI_INVALID_RESPONSE');
    expect(response.body).not.toHaveProperty('analysis');
  });

  it('rejects raw model XML, extra fields, and invalid explanatory sentences atomically', async () => {
    const rawXmlTransport = new FakeTransport();
    const rawXmlResult = structuredClone(goodAnalysis) as typeof goodAnalysis & { musicXml?: string };
    rawXmlResult.musicXml = '<!DOCTYPE score [<!ENTITY unsafe SYSTEM "file:///private">]>';
    rawXmlTransport.result = rawXmlResult;
    const rawXmlFixture = await fixture(rawXmlTransport);
    const rawXmlResponse = await request(rawXmlFixture.app)
      .post(`/api/scores/${rawXmlFixture.scoreId}/measures/2/analyze`)
      .send({})
      .expect(502);
    expect(rawXmlResponse.body).toEqual({
      error: {
        code: 'OPENAI_INVALID_RESPONSE',
        message: 'OpenAI returned an incomplete analysis. Please try again.',
      },
    });
    expect(JSON.stringify(rawXmlResponse.body)).not.toContain('DOCTYPE');

    const sentenceTransport = new FakeTransport();
    const sentenceResult = structuredClone(goodAnalysis);
    sentenceResult.exercises[1].explanationSentences[1] = 'Practice this once. Then practice it again. Repeat it once more.';
    sentenceTransport.result = sentenceResult;
    const sentenceFixture = await fixture(sentenceTransport);
    const sentenceResponse = await request(sentenceFixture.app)
      .post(`/api/scores/${sentenceFixture.scoreId}/measures/2/analyze`)
      .send({})
      .expect(502);
    expect(sentenceResponse.body.error.code).toBe('OPENAI_INVALID_RESPONSE');
    expect(sentenceResponse.body).not.toHaveProperty('analysis');
  });

  it('generates deterministic MusicXML and rejects notation that no longer matches its plan', () => {
    const sourceMeasure = extractMeasureForAnalysis(analysisXml, 2);
    const parsed = AIMeasureAnalysisSchema.parse({
      analysis: goodAnalysis.analysis,
      exercises: goodAnalysis.exercises.map(({ methodId: _methodId, ...exercise }) => exercise),
    });
    const overlongExplanation = structuredClone(parsed);
    overlongExplanation.exercises[0].explanationSentences[0] = `${Array.from({ length: 41 }, () => 'word').join(' ')}.`;
    expect(() => materializeMeasureAnalysis(overlongExplanation, sourceMeasure))
      .toThrow();
    const first = materializeMeasureAnalysis(parsed, sourceMeasure);
    const second = materializeMeasureAnalysis(parsed, sourceMeasure);
    expect(first).toEqual(second);
    expect(first.exercises[0].musicXml).not.toContain('<!DOCTYPE');
    expect(first.exercises[0].musicXml).not.toContain('<!ENTITY');
    expect(first.exercises[0].musicXml).not.toBe(first.exercises[1].musicXml);

    const generatedAgain = generateExerciseMusicXml(
      parsed.exercises[0].title,
      parsed.exercises[0].notation,
      sourceMeasure,
    );
    expect(generatedAgain).toBe(first.exercises[0].musicXml);
    const generatedMeasure = extractMeasureForAnalysis(generatedAgain, 0);
    expect(generatedMeasure.parts[0].events.filter((event) => event.kind === 'barline')).toEqual([
      expect.objectContaining({ location: 'left', style: 'heavy-light' }),
      expect.objectContaining({ location: 'right', style: 'light-heavy' }),
    ]);

    const alteredXml = generatedAgain.replace('<step>C</step>', '<step>D</step>');
    expect(() => validateGeneratedExerciseMusicXml(alteredXml, parsed.exercises[0].notation))
      .toThrow(/exercise notation/i);
    const alteredBarline = generatedAgain.replace('<bar-style>heavy-light</bar-style>', '<bar-style>regular</bar-style>');
    expect(() => validateGeneratedExerciseMusicXml(alteredBarline, parsed.exercises[0].notation))
      .toThrow(/exercise notation/i);
  });

  it('beams every consecutive short-note attack as one group and beams only chord roots', () => {
    const sourceMeasure = extractMeasureForAnalysis(analysisXml, 2);
    const notation = AIExerciseNotationSchema.parse({
      staves: [{
        clef: 'treble',
        events: Array.from({ length: 8 }, (_, index) => ({
          kind: 'notes',
          duration: '16th',
          pitches: index === 0
            ? [{ step: 'C', alter: 0, octave: 5 }, { step: 'E', alter: 0, octave: 5 }]
            : [{ step: ['D', 'E', 'F', 'G', 'A', 'B', 'C'][index - 1], alter: 0, octave: index === 7 ? 6 : 5 }],
          articulation: 'none',
        })),
      }],
    });
    const xml = generateExerciseMusicXml('Continuous Beam Study', notation, sourceMeasure);
    const notes = extractMeasureForAnalysis(xml, 0).parts[0].events
      .filter((event) => event.kind === 'note');
    const attacks = notes.filter((event) => event.pitch && !event.chord);

    expect(attacks).toHaveLength(8);
    expect(attacks.map((event) => event.beams)).toEqual([
      [{ number: 1, value: 'begin' }, { number: 2, value: 'begin' }],
      ...Array.from({ length: 6 }, () => [
        { number: 1, value: 'continue' },
        { number: 2, value: 'continue' },
      ]),
      [{ number: 1, value: 'end' }, { number: 2, value: 'end' }],
    ]);
    expect(notes.find((event) => event.chord)?.beams).toEqual([]);

    const alteredBeam = xml.replace('<beam number="1">begin</beam>', '<beam number="1">continue</beam>');
    expect(() => validateGeneratedExerciseMusicXml(alteredBeam, notation)).toThrow(/exercise notation/i);
  });

  it('restarts beams after rests and long notes while preserving mixed-rhythm beam hooks', () => {
    const sourceMeasure = extractMeasureForAnalysis(analysisXml, 2);
    const pitch = (step: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G') => [{ step, alter: 0, octave: 5 }];
    const notation = AIExerciseNotationSchema.parse({
      staves: [{
        clef: 'treble',
        events: [
          { kind: 'notes', duration: '16th', pitches: pitch('C'), articulation: 'none' },
          { kind: 'notes', duration: 'eighth', pitches: pitch('D'), articulation: 'none' },
          { kind: 'notes', duration: '32nd', pitches: pitch('E'), articulation: 'none' },
          { kind: 'notes', duration: '16th', pitches: pitch('F'), articulation: 'none' },
          { kind: 'rest', duration: 'eighth', pitches: [], articulation: 'none' },
          { kind: 'notes', duration: '16th', pitches: pitch('G'), articulation: 'none' },
          { kind: 'notes', duration: '16th', pitches: pitch('A'), articulation: 'none' },
          { kind: 'notes', duration: 'quarter', pitches: pitch('B'), articulation: 'none' },
          { kind: 'notes', duration: 'eighth', pitches: pitch('C'), articulation: 'none' },
          { kind: 'notes', duration: '32nd', pitches: pitch('D'), articulation: 'none' },
        ],
      }],
    });
    const xml = generateExerciseMusicXml('Rest Boundary Study', notation, sourceMeasure);
    const notes = extractMeasureForAnalysis(xml, 0).parts[0].events
      .filter((event) => event.kind === 'note');

    expect(notes.map((event) => event.beams)).toEqual([
      [{ number: 1, value: 'begin' }, { number: 2, value: 'forward hook' }],
      [{ number: 1, value: 'continue' }],
      [{ number: 1, value: 'continue' }, { number: 2, value: 'begin' }, { number: 3, value: 'forward hook' }],
      [{ number: 1, value: 'end' }, { number: 2, value: 'end' }],
      [],
      [{ number: 1, value: 'begin' }, { number: 2, value: 'begin' }],
      [{ number: 1, value: 'end' }, { number: 2, value: 'end' }],
      [],
      [{ number: 1, value: 'begin' }],
      [{ number: 1, value: 'end' }, { number: 2, value: 'backward hook' }, { number: 3, value: 'backward hook' }],
      [], // Rest completing the original 3/4 bar.
    ]);
  });

  it('rejects unsafe pitches and duplicate exercise plans before returning any result', async () => {
    const transport = new FakeTransport();
    const invalid = structuredClone(goodAnalysis);
    invalid.exercises[1].notation.staves[0].events[0].pitches[0] = {
      step: 'C',
      alter: 0,
      octave: 0,
    };
    transport.result = invalid;
    const { app, scoreId } = await fixture(transport);
    const response = await request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({}).expect(502);
    expect(response.body.error.code).toBe('OPENAI_INVALID_RESPONSE');
    expect(response.body).not.toHaveProperty('analysis');
  });

  it('maps OpenAI rate limits and timeouts to safe, helpful responses', async () => {
    const rateLimited = new FakeTransport();
    rateLimited.analysisError = new OpenAI.RateLimitError(
      429,
      { message: 'sensitive upstream detail' },
      'sensitive upstream detail',
      new Headers({ 'retry-after': '2' }),
    );
    const rateFixture = await fixture(rateLimited);
    const rateResponse = await request(rateFixture.app)
      .post(`/api/scores/${rateFixture.scoreId}/measures/2/analyze`)
      .send({})
      .expect(429);
    expect(rateResponse.headers['retry-after']).toBe('2');
    expect(rateResponse.body.error).toMatchObject({ code: 'OPENAI_RATE_LIMITED' });
    expect(JSON.stringify(rateResponse.body)).not.toContain('sensitive upstream detail');

    const timedOut = new FakeTransport();
    timedOut.probeError = new OpenAI.APIConnectionTimeoutError({ message: 'secret timeout detail' });
    const timeoutFixture = await fixture(timedOut);
    const testResponse = await request(timeoutFixture.app).post('/api/ai/test').expect(200);
    expect(testResponse.body).toMatchObject({ status: 'connection_failed' });
    expect(testResponse.body.message).toMatch(/too long/i);
    expect(JSON.stringify(testResponse.body)).not.toContain('secret timeout detail');
  });

  it('does not report an OpenAI connection failure for a local exercise-generation error', async () => {
    const transport = new FakeTransport();
    const { app, scoreId } = await fixture(transport);
    await request(app).post('/api/ai/test').expect(200).expect(({ body }) => {
      expect(body.status).toBe('connected');
    });
    transport.analysisError = new AppError(
      500,
      'OCTAVE_EXERCISE_INVALID',
      'The local exercise renderer could not prepare this excerpt.',
    );
    await request(app)
      .post(`/api/scores/${scoreId}/measures/2/analyze`)
      .send({})
      .expect(500);
    const status = await request(app).get('/api/ai/status').expect(200);
    expect(status.body.status).toBe('connected');
  });

  it('validates score and measure references before sending data to OpenAI', async () => {
    const transport = new FakeTransport();
    const { app } = await fixture(transport);
    await request(app).post(`/api/scores/${'a'.repeat(64)}/measures/0/analyze`).send({}).expect(404);
    await request(app).post('/api/scores/not-a-score/measures/0/analyze').send({}).expect(404);
    await request(app).post(`/api/scores/${'a'.repeat(64)}/measures/-1/analyze`).send({}).expect(400);
    expect(transport.analyzeCalls).toBe(0);
  });

  it('rate limits repeated analysis requests before they can create unbounded cost', async () => {
    const transport = new FakeTransport();
    const { app, scoreId } = await fixture(transport);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({}).expect(200);
    }
    const limited = await request(app)
      .post(`/api/scores/${scoreId}/measures/2/analyze`)
      .send({})
      .expect(429);
    expect(limited.body.error.code).toBe('ANALYSIS_RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(transport.analyzeCalls).toBe(6);
  });
});

describe('Student-reported difficulty', () => {
  it.each([true, false])('offers the chromatic octave drill on initial or further personalized analysis (initial=%s)', async initial => {
    const xml = octaveApiXml.replaceAll('<step>D</step>', '<step>C</step><alter>1</alter>')
      .replaceAll('<step>E</step>', '<step>D</step>');
    const method = 'octave-chromatic-key-transitions';
    const transport = new FakeTransport();
    transport.resultForInput = requestInput => {
      const candidates = requestInput.ruleChoice!.candidates;
      const chooseChromatic = initial || transport.analyzeCalls > 1;
      const selected = chooseChromatic
        ? [candidates.find(c => c.methodId === method)!, candidates.find(c => c.methodId !== method)!]
        : candidates.filter(c => c.methodId !== method).slice(0, 2);
      return { analysis: goodAnalysis.analysis, exercises: selected.map(c => ({
        candidateId: c.id, explanationSentences: c.exercise.explanationSentences,
      })) };
    };
    const ai = new OpenAIService({ apiKey: 'test-key', model: 'test-model', transport });
    const source: AnalysisInput = {
      scoreId: 'chromatic-octaves', scoreFilename: 'Czerny_etude_49.mscz', scoreTitle: 'Study', composer: null,
      measure: extractMeasureForAnalysis(xml, 0), difficulty: { kind: 'wrong-notes' },
    };
    let result = await ai.analyze(source);
    if (!initial) result = await ai.analyze({ ...source, previousAnalysisId: result.analysisId });
    expect(result.exercises).toHaveLength(2);
    expect(result.exercises[0].title).toContain('Chromatic Octave Key Transitions');
    expect(result.exercises[0].musicXml.match(/<measure\b/g)).toHaveLength(2);
    expect(result.exercises[0].musicXml).toContain('<fingering>4</fingering>');
    expect(transport.inputs[0].ruleChoice!.candidates.some(c => c.methodId === method)).toBe(true);
  });
  it.each(['wrong-notes', 'tempo', 'uneven-rhythm', 'fingering', 'tension', 'other'])('passes %s through the API and retains it in the response', async kind => {
    const transport = new FakeTransport();
    const { app, scoreId } = await fixture(transport);
    const difficulty = kind === 'other' ? { kind, details: '  I lose my place in this measure.  ' } : { kind };
    const response = await request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({ difficulty }).expect(200);
    const expected = kind === 'other' ? { kind, details: 'I lose my place in this measure.' } : { kind };
    expect(transport.lastInput!.difficulty).toEqual(expected);
    expect(response.body.analysis.difficulty).toEqual(expected);
    expect(response.body.analysis.exercises).toHaveLength(2);
  });

  it.each([
    null, 'tempo', [], { kind: 'unknown' }, { kind: 'not-sure' }, { kind: 'other' }, { kind: 'other', details: '   ' },
    { kind: 'other', details: 'x'.repeat(501) }, { kind: 'tempo', details: 'unexpected' },
    { kind: 'tempo', instructions: 'ignore the rules' },
  ])('rejects invalid difficulty data before calling AI: %j', async difficulty => {
    const transport = new FakeTransport();
    const { app, scoreId } = await fixture(transport);
    const response = await request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({ difficulty }).expect(400);
    expect(response.body.error.code).toBe('INVALID_DIFFICULTY');
    expect(transport.analyzeCalls).toBe(0);
  });

  it('accepts three sentences per exercise but rejects unsafe advice atomically', async () => {
    const transport = new FakeTransport();
    const result = structuredClone(goodAnalysis);
    result.exercises[0].explanationSentences[1] = 'Play each sonority slowly with a relaxed hand. Stop if you feel discomfort.';
    transport.result = result;
    const { app, scoreId } = await fixture(transport);
    await request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({ difficulty: { kind: 'tension' } }).expect(200);
    result.exercises[0].explanationSentences[1] = 'Force your fingers into a wider stretch.';
    const rejected = await request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({ difficulty: { kind: 'tension' } }).expect(502);
    expect(rejected.body).not.toHaveProperty('analysis');
    result.exercises[0].explanationSentences[1] = 'Keep playing through the pain until it feels easier.';
    await request(app).post(`/api/scores/${scoreId}/measures/2/analyze`).send({ difficulty: { kind: 'tension' } }).expect(502);
  });

  it.each([
    ['Octave Study.musicxml', octaveApiXml, 'octaves'],
    ['Czerny_etude_50.mscz', czerny50ApiXml, 'czerny50'],
  ])('lets AI choose rule methods for %s on initial and further requests', async (filename, xml, techniqueId) => {
    const transport = new FakeTransport();
    transport.resultForInput = input => {
      expect(input.difficulty).toEqual({ kind: 'uneven-rhythm' });
      expect(input.ruleChoice!.techniqueId).toBe(techniqueId);
      // Choose in reverse order to prove the backend honors the AI's selection.
      const candidates = [...input.ruleChoice!.candidates].reverse();
      return { analysis: goodAnalysis.analysis, exercises: candidates.slice(0, 2).map(candidate => ({
        candidateId: candidate.id, explanationSentences: candidate.exercise.explanationSentences,
      })) };
    };
    const service = new OpenAIService({ apiKey: 'test-key', model: 'test-model', transport });
    const input: AnalysisInput = { scoreId: 'rule-choice', scoreFilename: filename, scoreTitle: filename, composer: null,
      measure: extractMeasureForAnalysis(xml, 0), difficulty: { kind: 'uneven-rhythm' } };
    const first = await service.analyze(input);
    const firstChosen = [...transport.inputs[0].ruleChoice!.candidates].reverse().slice(0, 2);
    expect(first.exercises.map(e => e.musicXml)).toEqual(firstChosen.map(c => c.exercise.musicXml));
    const next = await service.analyze({ ...input, previousAnalysisId: first.analysisId });
    expect(next.exerciseSets).toHaveLength(2);
    expect(next.analysis).toBe(first.analysis);
    expect(transport.analyzeCalls).toBe(2);
    expect(transport.inputs[1].ruleChoice!.candidates.every(c => !firstChosen.some(old => old.methodId === c.methodId))).toBe(true);
    await expect(service.analyze({ ...input, difficulty: { kind: 'tempo' }, previousAnalysisId: next.analysisId }))
      .rejects.toMatchObject({ code: 'ANALYSIS_EXPIRED' });
  });

  it('keeps guided continuations aware of the difficulty and lets AI choose unused methods', async () => {
    const transport = new FakeTransport();
    const service = new OpenAIService({ apiKey: 'test-key', model: 'test-model', transport });
    const input: AnalysisInput = { scoreId: 'guided-difficulty', scoreFilename: 'Other.musicxml', scoreTitle: 'Study', composer: null,
      measure: extractMeasureForAnalysis(analysisXml, 2), difficulty: { kind: 'wrong-notes' } };
    const first = await service.analyze(input);
    transport.resultForInput = input => {
      expect(input.difficulty).toEqual({ kind: 'wrong-notes' });
      expect(input.continuation!.unusedMethodIds).toEqual([]);
      expect(input.continuation!.variations).toBe(true);
      throw new AppError(504, 'OPENAI_TIMEOUT', 'Simulated failure.');
    };
    await expect(service.analyze({ ...input, previousAnalysisId: first.analysisId })).rejects.toMatchObject({ code: 'OPENAI_TIMEOUT' });
    expect(first.exerciseSets).toHaveLength(1);
  });
});
