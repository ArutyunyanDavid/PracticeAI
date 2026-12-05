import { chromium } from 'playwright-core';
import path from 'node:path';
import process from 'node:process';

const baseUrl = process.env.PRACTICE_STUDIO_URL ?? 'http://localhost:5173';
const executablePath = process.env.BROWSER_PATH
  ?? (process.platform === 'win32'
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    : undefined);

const SCORE_TITLE = 'Czerny Étude No. 49';
const COMPOSER = 'Carl Czerny';
const SCORE_FILENAME = 'Czerny_etude_49.mscz';
const CZERNY_1_TITLE = 'Czerny Étude No. 1';
const CZERNY_1_FILENAME = 'Czerny_Etude_1.mscz';
const CZERNY_50_TITLE = 'Czerny Étude No. 50';
const CZERNY_50_FILENAME = 'Czerny_etude_50.mscz';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function deferred() {
  let resolve;
  const promise = new Promise((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function jsonBody(value) {
  return JSON.stringify(value);
}

function exerciseMusicXml(marker, exerciseNumber) {
  const pitchSets = {
    Baseline: exerciseNumber === 1 ? ['C', 'D', 'E', 'F'] : ['G', 'A', 'B', 'C'],
    Newest: exerciseNumber === 1 ? ['F', 'A', 'C', 'F'] : ['D', 'G', 'B', 'D'],
    Stale: exerciseNumber === 1 ? ['A', 'B', 'C', 'D'] : ['E', 'F', 'G', 'A'],
  };
  const pitches = pitchSets[marker] ?? ['C', 'E', 'G', 'C'];
  const beamValue = (index) => index === 0 ? 'begin' : index === pitches.length - 1 ? 'end' : 'continue';
  const singleLine = (octave, fingering) => pitches.map((step, index) => [
    '<note>',
    `<pitch><step>${step}</step><octave>${index === 3 && step === 'C' ? octave + 1 : octave}</octave></pitch>`,
    '<duration>2</duration><voice>1</voice><type>eighth</type><staff>1</staff>',
    `<beam number="1">${beamValue(index)}</beam>`,
    `<notations><technical><fingering>${fingering}</fingering></technical></notations>`,
    '</note>',
  ].join('')).join('');
  const octaveLine = (octave, staff) => pitches.map((step, index) => [
    '<note>',
    `<pitch><step>${step}</step><octave>${octave}</octave></pitch>`,
    `<duration>2</duration><voice>${staff}</voice><type>eighth</type><staff>${staff}</staff>`,
    `<beam number="1">${beamValue(index)}</beam>`,
    '</note>',
    '<note><chord/>',
    `<pitch><step>${step}</step><octave>${octave + 1}</octave></pitch>`,
    `<duration>2</duration><voice>${staff}</voice><type>eighth</type><staff>${staff}</staff>`,
    '</note>',
  ].join('')).join('');

  const measures = exerciseNumber === 1
    ? [
        '<measure number="1" implicit="yes">',
        '<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>',
        '<clef><sign>G</sign><line>2</line></clef></attributes>',
        '<barline location="left"><bar-style>heavy-light</bar-style></barline>',
        '<direction placement="above"><direction-type><words>Finger five only</words></direction-type></direction>',
        singleLine(6, 5),
        '<barline location="right"><bar-style>regular</bar-style></barline>',
        '</measure>',
        '<measure number="2" implicit="yes"><print new-system="yes"/>',
        '<direction placement="above"><direction-type><words>Thumb only</words></direction-type></direction>',
        singleLine(5, 1),
        '<barline location="right"><bar-style>light-heavy</bar-style></barline>',
        '</measure>',
      ].join('')
    : [
        '<measure number="1" implicit="yes">',
        '<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>',
        '<staves>2</staves>',
        '<clef number="1"><sign>G</sign><line>2</line></clef>',
        '<clef number="2"><sign>F</sign><line>4</line></clef></attributes>',
        '<barline location="left"><bar-style>heavy-light</bar-style></barline>',
        octaveLine(5, 1),
        '<backup><duration>8</duration></backup>',
        octaveLine(2, 2),
        '<barline location="right"><bar-style>light-heavy</bar-style></barline>',
        '</measure>',
      ].join('');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<score-partwise version="4.0">',
    `<work><work-title>${marker} exercise ${exerciseNumber}</work-title></work>`,
    '<part-list><score-part id="P1"><part-name>Practice Exercise</part-name></score-part></part-list>',
    `<part id="P1">${measures}</part></score-partwise>`,
  ].join('');
}

function analysisPayload(requestDetails, marker, { exerciseCount = 2, hasMoreExercises = true } = {}) {
  const analysisId = `00000000-0000-0000-0000-${String(requestDetails.sequence).padStart(12, '0')}`;
  const exercises = [1, 2].slice(0, exerciseCount).map((number) => ({
    title: `${marker} exercise ${number}`,
    explanationSentences: [
      `${marker} target ${number} uses the selected musical material.`,
      `${marker} practice ${number} repeats the notated pattern evenly. Keep your hand relaxed.`,
    ],
    musicXml: exerciseMusicXml(marker, number),
  }));

  return {
    requestId: requestDetails.body.requestId,
    analysis: {
      analysisId,
      scoreId: requestDetails.scoreId,
      scoreTitle: SCORE_TITLE,
      composer: COMPOSER,
      measure: requestDetails.responseMeasures[0],
      measures: requestDetails.responseMeasures,
      analysis: analysisText(marker, requestDetails.responseMeasureLabel),
      exercises,
      hasMoreExercises,
      exerciseSets: [{ id: analysisId, exercises, generatedAt: new Date().toISOString() }],
      model: 'gpt-5-mini-ui-test',
      reasoningEffort: 'medium',
      generatedAt: new Date(Date.UTC(2026, 9, 17, 12, 0, requestDetails.sequence)).toISOString(),
    },
  };
}

function analysisText(marker, measureLabel) {
  return `${marker} technical analysis for measure ${measureLabel}. Practice the main difficulty slowly and keep the movement relaxed.`;
}

async function installAiMocks(targetPage) {
  const previousAnalyses = new Map();
  const queuedAnalyses = [];
  const unexpectedRequests = [];
  let analysisRequestCount = 0;

  await targetPage.route('**/api/ai/{status,test}', async (route) => {
    unexpectedRequests.push('The reader requested a removed connection check: ' + route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  await targetPage.route('**/api/scores/*/measures/*/analyze', async (route) => {
    analysisRequestCount += 1;
    const request = route.request();
    const match = new URL(request.url()).pathname.match(
      /^\/api\/scores\/([^/]+)\/measures\/(\d+)\/analyze$/,
    );
    let body = {};
    try {
      const postData = request.postData();
      body = postData ? JSON.parse(postData) : {};
    } catch {
      // The assertion below will provide a focused error for malformed JSON.
    }

    const details = {
      sequence: analysisRequestCount,
      method: request.method(),
      scoreId: match ? decodeURIComponent(match[1]) : '',
      measureIndex: match ? Number(match[2]) : Number.NaN,
      body,
    };
    const plan = queuedAnalyses.shift();

    if (!plan) {
      unexpectedRequests.push(`Unplanned analysis request: ${request.method()} ${request.url()}`);
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: jsonBody({ error: { code: 'UNPLANNED_TEST_REQUEST', message: 'No mocked response was queued.' } }),
      });
      return;
    }

    details.responseMeasures = Array.isArray(plan.measure) ? plan.measure : [plan.measure ?? { index: details.measureIndex, label: String(details.measureIndex + 1) }];
    details.responseMeasureLabel = details.responseMeasures.map((measure) => measure.label).join('–');
    plan.startedDeferred.resolve(details);
    const outcome = await plan.outcomeDeferred.promise;
    if (outcome.kind === 'success') {
      const payload = analysisPayload(details, outcome.marker, outcome.options);
      const prior = previousAnalyses.get(body.previousAnalysisId);
      if (prior) {
        payload.analysis.analysis = prior.analysis;
        payload.analysis.exerciseSets = [...prior.exerciseSets, ...payload.analysis.exerciseSets];
      }
      previousAnalyses.set(payload.analysis.analysisId, payload.analysis);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: jsonBody(payload),
      });
    } else {
      await route.fulfill({
        status: outcome.status,
        contentType: 'application/json',
        headers: outcome.retryAfter ? { 'Retry-After': outcome.retryAfter } : {},
        body: jsonBody({ error: { code: outcome.code, message: outcome.message } }),
      });
    }
    plan.completedDeferred.resolve();
  });

  return {
    queueAnalysis(measure) {
      const startedDeferred = deferred();
      const outcomeDeferred = deferred();
      const completedDeferred = deferred();
      queuedAnalyses.push({ measure, startedDeferred, outcomeDeferred, completedDeferred });
      return {
        started: startedDeferred.promise,
        completed: completedDeferred.promise,
        succeed(marker, options) {
          outcomeDeferred.resolve({ kind: 'success', marker, options });
        },
        fail(status, code, message, retryAfter) {
          outcomeDeferred.resolve({ kind: 'failure', status, code, message, retryAfter });
        },
      };
    },
    get analysisRequestCount() {
      return analysisRequestCount;
    },
    get queuedAnalysisCount() {
      return queuedAnalyses.length;
    },
    unexpectedRequests,
  };
}

async function waitForCount(locator, expected, message, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  let actual = await locator.count();
  while (actual !== expected && Date.now() < deadline) {
    await locator.page().waitForTimeout(50);
    actual = await locator.count();
  }
  assert(actual === expected, `${message} Expected ${expected}, found ${actual}.`);
}

async function scoreCardFor(targetPage, score) {
  const stableCard = targetPage.locator(`[data-score-filename="${score.filename}"]`);
  if (await stableCard.count()) return stableCard.first();

  const articleCard = targetPage.locator('main article').filter({ hasText: score.relativePath });
  assert(
    await articleCard.count() === 1,
    `Expected one library card for ${score.filename}, found ${await articleCard.count()}.`,
  );
  return articleCard.first();
}

async function allScoreCards(targetPage) {
  const stableCards = targetPage.locator('[data-testid="score-card"]');
  return await stableCards.count() ? stableCards : targetPage.locator('main article');
}

async function openScoreFromLibrary(targetPage, score) {
  const card = await scoreCardFor(targetPage, score);
  if (await card.evaluate((element) => element.matches('button, a'))) {
    await card.click();
    return;
  }

  const openControl = card.getByRole('button', { name: /open/i });
  assert(await openControl.count() === 1, `The ${score.filename} card has no unique open control.`);
  await openControl.click();
}

async function assertLibraryVisible(targetPage, scores) {
  await targetPage.getByText('Music library', { exact: true }).first().waitFor();
  await targetPage.getByRole('heading', { name: /choose a score.*start practicing/i, level: 1 }).waitFor();
  const cards = await allScoreCards(targetPage);
  await waitForCount(cards, scores.length, 'The library did not display every discovered score.');

  for (const score of scores) {
    const card = await scoreCardFor(targetPage, score);
    await card.getByText(score.title, { exact: true }).waitFor();
    await card.getByText(score.composer ?? 'Composer not listed', { exact: true }).waitFor();
  }
}

async function assertSelectedMeasure(assistant, expectedIndex) {
  const chips = assistant.locator('[data-selected-measure]');
  await waitForCount(chips, 1, 'Exactly one measure should be selected.');
  const index = Number(await chips.first().getAttribute('data-selected-measure'));
  const label = (await chips.first().innerText()).trim();
  if (expectedIndex !== undefined) {
    assert(index === expectedIndex, `Expected selected measure index ${expectedIndex}, found ${index}.`);
  }
  return { index, label };
}

async function assertNoSelection(page, assistant) {
  await waitForCount(assistant.locator('[data-selected-measure]'), 0, 'The measure selection was not cleared.');
  await waitForCount(
    page.locator('[data-score-page]:visible [data-measure-highlight]:visible'),
    0,
    'The visual measure highlight was not cleared.',
  );
}

async function assertOneHighlight(page, pageNumber) {
  await waitForCount(
    page.locator(`[data-score-page="${pageNumber}"] [data-measure-highlight]:visible`),
    1,
    `Expected one highlighted measure on score page ${pageNumber}.`,
  );
}

async function assertAnalysis(assistant, marker, measure, feedbackMarker = marker, setIndex = 0, exerciseCount = 2) {
  const panel = assistant.getByTestId('measure-analysis');
  const measures = Array.isArray(measure) ? measure : [measure];
  const label = measures.map((item) => item.label).join('–');
  await waitForCount(panel, 1, 'The Practice Assistant must show one analysis panel.');
  await panel.getByText(analysisText(feedbackMarker, label), { exact: true }).waitFor();
  await panel.getByText(`${measures.length === 2 ? 'Measures' : 'Measure'} ${label}`, { exact: true }).waitFor();
  await panel.getByText(SCORE_TITLE, { exact: true }).waitFor();

  const set = panel.getByTestId('exercise-set').nth(setIndex);
  await set.getByRole('heading', { name: `Set ${setIndex + 1}`, exact: true }).waitFor();
  const exercises = set.getByTestId('practice-exercise');
  await waitForCount(exercises, exerciseCount, 'The exercise set has the wrong number of exercises.');
  for (let index = 0; index < exerciseCount; index += 1) {
    const exerciseNumber = index + 1;
    const exercise = exercises.nth(index);
    await exercise.getByText(`${marker} exercise ${exerciseNumber}`, { exact: true }).waitFor();
    const sentences = exercise.getByTestId('exercise-explanation-sentence');
    await waitForCount(sentences, 2, `Exercise ${exerciseNumber} must show both advice descriptions.`);
    await exercise.getByText(`${marker} target ${exerciseNumber} uses the selected musical material.`, { exact: true }).waitFor();
    await exercise.getByText(`${marker} practice ${exerciseNumber} repeats the notated pattern evenly. Keep your hand relaxed.`, { exact: true }).waitFor();
    const sentenceCount = (await sentences.allTextContents()).flatMap(text => [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)]).length;
    assert(sentenceCount === 3, `Exercise ${exerciseNumber} did not display all three advice sentences.`);
  }

  const notationRoots = set.getByTestId('exercise-notation');
  await waitForCount(notationRoots, exerciseCount, 'Each exercise must have its own notation viewer.');
  await waitForCount(panel.getByTestId('exercise-notation-error'), 0, 'An exercise notation viewer failed.');
  for (let index = 0; index < exerciseCount; index += 1) {
    const notation = notationRoots.nth(index);
    await notation.locator('svg').waitFor({ state: 'visible', timeout: 20_000 });
    const scoreBounds = await notation.boundingBox();
    const adviceBounds = await exercises.nth(index).locator('dl').boundingBox();
    assert(adviceBounds && scoreBounds && adviceBounds.y >= scoreBounds.y + scoreBounds.height,
      `Exercise ${index + 1} advice must appear below its own score.`);
    assert(await notation.locator('g.vf-measure').count() > 0, `Exercise ${index + 1} has no rendered measure.`);
    const renderedBeamCount = await notation.locator('g.vf-beam').count();
    assert(
      renderedBeamCount === 2,
      `Exercise ${index + 1} rendered ${renderedBeamCount} beam groups instead of two continuous staff/pass groups.`,
    );
    if (index === 0) {
      const boundaryWidths = await notation.locator('g.vf-measure').evaluateAll((measures) => (
        measures.map((measure) => [...measure.children]
          .filter((child) => (
            child.tagName.toLowerCase() === 'rect'
            && Number(child.getAttribute('height')) >= 30
          ))
          .map((barline) => Number(barline.getAttribute('width'))))
      ));
      assert(
        JSON.stringify(boundaryWidths) === JSON.stringify([[1], [1, 3]]),
        `Expected a regular exercise boundary and final barline; got ${JSON.stringify(boundaryWidths)}.`,
      );
    }
    assert(await notation.locator('path').count() > 0, `Exercise ${index + 1} has no rendered notation paths.`);
    assert(!(await notation.innerText()).includes('<score-partwise'), 'Raw MusicXML was displayed to the user.');
  }
  return notationRoots.evaluateAll((nodes) => nodes.map((node) => node.querySelector('svg')?.innerHTML ?? ''));
}

function assertRequestMatchesSelection(details, selection) {
  const measures = Array.isArray(selection) ? selection : [selection];
  assert(details.method === 'POST', `Expected an analysis POST, received ${details.method}.`);
  assert(
    details.measureIndex === measures[0].index,
    `Analyze captured measure index ${details.measureIndex}; expected ${measures[0].index}.`,
  );
  assert(JSON.stringify(details.body.measureIndices) === JSON.stringify(measures.map((measure) => measure.index)), 'The request did not include the entire selection in score order.');
  if (details.body.measureLabel !== undefined) {
    assert(
      details.body.measureLabel === selection.label,
      `Analyze captured measure label ${details.body.measureLabel}; expected ${selection.label}.`,
    );
  }
  assert(
    typeof details.body.requestId === 'string' && /^request-\d+$/.test(details.body.requestId),
    'The analysis request did not include a valid client request identifier.',
  );
  assert(details.scoreId.length > 0, 'The analysis request did not include a score ID.');
}

async function verifyDifficultyFlow(browser, score) {
  const target = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  target.on('pageerror', error => errors.push(error.message));
  try {
    const mocks = await installAiMocks(target);
    await target.goto(`${baseUrl}/?score=${score.id}`);
    await target.locator('[data-score-page="1"] svg').waitFor({ state: 'visible' });
    const assistant = target.getByTestId('practice-assistant');
    const nodes = target.locator('[data-score-page="1"] g.vf-measure');
    const ids = await nodes.evaluateAll(elements => [...new Set(elements.map(element => element.id))]);
    const select = async index => {
      const position = await nodes.evaluateAll((elements, id) => elements.findIndex(element => element.id === id), ids[index]);
      const element = nodes.nth(position);
      await element.scrollIntoViewIfNeeded();
      const box = await element.locator(':scope > path').first().boundingBox();
      await target.mouse.click(box.x + box.width / 2, box.y + 10);
      const chip = assistant.locator('[data-selected-measure]');
      await chip.waitFor();
      return { index: Number(await chip.getAttribute('data-selected-measure')), label: (await chip.innerText()).trim() };
    };
    const open = () => assistant.getByRole('button', { name: /What Are You Struggling With/ }).click();
    const analyze = () => assistant.getByRole('button', { name: 'Analyze Measure', exact: true }).click();
    const firstMeasure = await select(0);
    await open();
    assert(await assistant.getByRole('radio').count() === 6, 'Expected six difficulty options.');
    assert(await assistant.getByRole('radio', { name: "I'm not sure", exact: true }).count() === 0, 'Removed difficulty is still visible.');
    await assistant.getByRole('radio', { name: 'Other', exact: true }).check();
    assert(await assistant.getByRole('button', { name: 'Analyze Measure', exact: true }).isDisabled(), 'Empty Other should require a description.');
    const text = assistant.getByRole('textbox', { name: /Describe your difficulty/ });
    assert(await text.getAttribute('maxlength') === '500', 'Other text must have a length limit.');
    await text.fill('I lose my place when moving between notes.');
    await assertSelectedMeasure(assistant, firstMeasure.index);
    await assistant.getByRole('button', { name: 'Clear difficulty', exact: true }).click();
    assert(await assistant.locator('input[type="radio"]:checked').count() === 0, 'Clearing difficulty left an option selected.');
    assert(await assistant.getByRole('button', { name: 'Analyze Measure', exact: true }).isEnabled(), 'Analysis should work without a difficulty.');
    await assistant.getByRole('radio', { name: 'Uneven rhythm', exact: true }).check();
    await target.screenshot({ path: path.resolve('.cache/difficulty-panel.png') });
    assert(mocks.analysisRequestCount === 0, 'Editing difficulty must not start analysis.');
    const first = mocks.queueAnalysis(firstMeasure);
    await analyze();
    const firstRequest = await first.started;
    assert(firstRequest.body.difficulty.kind === 'uneven-rhythm', 'Analyze omitted the captured difficulty.');
    await select(0);
    await open();
    await assistant.getByRole('radio', { name: 'Playing wrong notes', exact: true }).check();
    first.succeed('Focus');
    await first.completed;
    await assertAnalysis(assistant, 'Focus', firstMeasure);
    await assistant.getByTestId('analysis-difficulty').getByText('Your focus: Uneven rhythm', { exact: true }).waitFor();
    await waitForCount(assistant.getByText('What This Exercise Develops:', { exact: true }), 2, 'Missing skill headings.');
    await waitForCount(assistant.getByText('How to Practice:', { exact: true }), 2, 'Missing practice headings.');
    const secondMeasure = await select(1);
    await open();
    assert(await assistant.locator('input[type="radio"]:checked').count() === 0, 'A different measure inherited the previous draft.');
    await assistant.getByRole('radio', { name: 'Hand tension or discomfort', exact: true }).check();
    const failedMore = mocks.queueAnalysis(firstMeasure);
    await assistant.getByRole('button', { name: 'Give More Exercises', exact: true }).click();
    const failedMoreRequest = await failedMore.started;
    assert(failedMoreRequest.body.difficulty.kind === 'uneven-rhythm', 'More used the highlighted measure difficulty instead of the displayed analysis.');
    assertRequestMatchesSelection(failedMoreRequest, firstMeasure);
    await assertSelectedMeasure(assistant, secondMeasure.index);
    failedMore.fail(502, 'OPENAI_INVALID_RESPONSE', 'The new descriptions were incomplete.');
    await failedMore.completed;
    await assistant.getByRole('alert').waitFor();
    await assertAnalysis(assistant, 'Focus', firstMeasure);
    const more = mocks.queueAnalysis(firstMeasure);
    await assistant.getByRole('button', { name: 'Give More Exercises', exact: true }).click();
    const moreRequest = await more.started;
    assert(moreRequest.body.previousAnalysisId === failedMoreRequest.body.previousAnalysisId, 'Failure changed the history.');
    more.succeed('FocusMore');
    await more.completed;
    await assertAnalysis(assistant, 'FocusMore', firstMeasure, 'Focus', 1);
    await select(0);
    await open();
    await assistant.getByRole('radio', { name: 'Other', exact: true }).check();
    await assistant.getByRole('textbox', { name: /Describe your difficulty/ }).fill('  I need help with finger changes.  ');
    const changed = mocks.queueAnalysis(firstMeasure);
    await analyze();
    const changedRequest = await changed.started;
    assert(changedRequest.body.difficulty.details === 'I need help with finger changes.', 'Other text was not trimmed and sent.');
    assert(changedRequest.body.previousAnalysisId === undefined, 'Changed difficulty reused an incompatible history.');
    assert(changedRequest.body.generationSessionId !== firstRequest.body.generationSessionId, 'Changed difficulty reused the old session.');
    await waitForCount(assistant.getByTestId('practice-exercise'), 4, 'Changing difficulty erased earlier exercises while loading.');
    changed.fail(502, 'OPENAI_INVALID_RESPONSE', 'Please try again.');
    await changed.completed;
    await assistant.getByRole('alert').waitFor();
    await waitForCount(assistant.getByTestId('practice-exercise'), 4, 'Failed new analysis erased earlier exercises.');
    await select(0);
    const replacement = mocks.queueAnalysis(firstMeasure);
    await analyze();
    await replacement.started;
    replacement.succeed('ChangedFocus');
    await replacement.completed;
    await assertAnalysis(assistant, 'ChangedFocus', firstMeasure);
    await waitForCount(assistant.getByTestId('practice-exercise'), 2, 'Successful new difficulty did not replace the earlier sets.');
    await target.screenshot({ path: path.resolve('.cache/exercise-descriptions.png') });
    await select(0);
    await open();
    await target.setViewportSize({ width: 390, height: 844 });
    const bounds = await target.locator('#student-difficulty-panel').boundingBox();
    assert(bounds && bounds.width <= 390, 'The difficulty panel overflows on mobile.');
    assert(errors.length === 0 && mocks.unexpectedRequests.length === 0, [...errors, ...mocks.unexpectedRequests].join('\n'));
  } finally {
    await target.close();
  }
}

const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const browserErrors = [];
let expectedRateLimitConsoleErrors = 0;
let expectedRepeatedExerciseErrors = 0;

page.on('pageerror', (error) => browserErrors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() !== 'error') return;
  if (message.text().includes('status of 429 (Too Many Requests)')) {
    // Chromium reports intentionally mocked non-2xx fetches in the console.
    expectedRateLimitConsoleErrors += 1;
    return;
  }
  if (message.text().includes('status of 502 (Bad Gateway)') && expectedRepeatedExerciseErrors === 0) {
    expectedRepeatedExerciseErrors += 1;
    return;
  }
  browserErrors.push(`console: ${message.text()}`);
});

try {
  const aiMocks = await installAiMocks(page);
  const scoreContentRequests = [];
  page.on('request', (browserRequest) => {
    if (/\/api\/scores\/[^/]+\/content$/.test(new URL(browserRequest.url()).pathname)) {
      scoreContentRequests.push(browserRequest.url());
    }
  });

  const libraryResponse = await page.request.get(`${baseUrl}/api/scores`);
  assert(libraryResponse.ok(), `The score library API returned ${libraryResponse.status()}.`);
  const libraryPayload = await libraryResponse.json();
  const discoveredScores = libraryPayload.scores;
  assert(Array.isArray(discoveredScores), 'The score library API did not return a scores array.');
  const primaryScore = discoveredScores.find((score) => score.filename === SCORE_FILENAME);
  const czerny1Score = discoveredScores.find((score) => score.filename === CZERNY_1_FILENAME);
  const czerny50Score = discoveredScores.find((score) => score.filename === CZERNY_50_FILENAME);
  assert(primaryScore, `The library did not discover ${SCORE_FILENAME}.`);
  assert(czerny1Score, `The library did not discover ${CZERNY_1_FILENAME}.`);
  assert(czerny50Score, `The library did not discover ${CZERNY_50_FILENAME}.`);
  assert(
    primaryScore.title === SCORE_TITLE && primaryScore.composer === COMPOSER,
    `Unexpected Czerny metadata: ${JSON.stringify(primaryScore)}.`,
  );
  assert(
    czerny1Score.title === CZERNY_1_TITLE && czerny1Score.composer === COMPOSER,
    `Unexpected Czerny No. 1 metadata: ${JSON.stringify(czerny1Score)}.`,
  );
  assert(
    czerny50Score.title === CZERNY_50_TITLE && czerny50Score.composer === COMPOSER,
    `Unexpected Czerny No. 50 metadata: ${JSON.stringify(czerny50Score)}.`,
  );

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await assertLibraryVisible(page, discoveredScores);
  await waitForCount(page.locator('[data-score-page]'), 0, 'The homepage opened a score before the user chose one.');
  await waitForCount(page.getByTestId('practice-assistant'), 0, 'The homepage opened the Practice Assistant prematurely.');
  assert(scoreContentRequests.length === 0, 'The homepage fetched score content before a score was chosen.');

  const refreshedLibrary = page.waitForResponse((response) => (
    new URL(response.url()).pathname === '/api/scores'
      && response.request().method() === 'GET'
      && response.status() === 200
  ));
  await page.getByRole('button', { name: 'Refresh library' }).click();
  await refreshedLibrary;
  await assertLibraryVisible(page, discoveredScores);

  // Verify the added score and No. 50 both open and render before exercising the
  // established selection regression flow on No. 49.
  await openScoreFromLibrary(page, czerny1Score);
  assert(new URL(page.url()).searchParams.get('score') === czerny1Score.id, 'Opening Czerny No. 1 did not update the score URL.');
  await page.getByRole('heading', { name: CZERNY_1_TITLE, exact: true }).first().waitFor({ timeout: 120_000 });
  await page.locator('[data-score-page="1"] svg').waitFor({ state: 'visible', timeout: 120_000 });
  await page.getByRole('button', { name: /Back to library/i }).click();
  await assertLibraryVisible(page, discoveredScores);

  await openScoreFromLibrary(page, czerny50Score);
  assert(new URL(page.url()).searchParams.get('score') === czerny50Score.id, 'Opening Czerny No. 50 did not update the score URL.');
  await page.getByRole('heading', { name: CZERNY_50_TITLE, exact: true }).first().waitFor({ timeout: 120_000 });
  await page.locator('[data-score-page="1"] svg').waitFor({ state: 'visible', timeout: 120_000 });
  await page.getByRole('button', { name: /Back to library/i }).click();
  await assertLibraryVisible(page, discoveredScores);

  // Run the complete reader, selection, and AI regression suite on Czerny No. 49.
  await openScoreFromLibrary(page, primaryScore);
  assert(new URL(page.url()).searchParams.get('score') === primaryScore.id, 'Opening Czerny No. 49 did not update the score URL.');
  await page.getByRole('heading', { name: SCORE_TITLE, exact: true }).first().waitFor({ timeout: 120_000 });
  await page.locator('[data-score-page="1"] svg').waitFor({ state: 'visible', timeout: 120_000 });
  await page.getByText('Click a measure to begin').waitFor({ state: 'visible', timeout: 120_000 });

  const desktopAssistant = page.getByTestId('practice-assistant');
  await waitForCount(desktopAssistant, 1, 'Exactly one Practice Assistant should be mounted.');
  await waitForCount(desktopAssistant.getByRole('button', { name: 'Test AI Connection' }), 0, 'The connection-test button should be removed.');
  await waitForCount(desktopAssistant.getByText('OpenAI connection', { exact: true }), 0, 'The connection panel should be removed.');

  const measures = page.locator('.score-canvas g.vf-measure');
  const measureCount = await measures.count();
  assert(
    measureCount >= 50,
    `Expected a complex piano score with at least 50 rendered staff-measures, found ${measureCount}.`,
  );

  const indicator = page.getByTestId('page-indicator');
  const indicatorText = (await indicator.innerText()).replace(/\s+/g, ' ').trim();
  const pageCountMatch = indicatorText.match(/^Page 1 of (\d+)$/);
  assert(pageCountMatch && Number(pageCountMatch[1]) >= 2, `Expected a multi-page score, found "${indicatorText}".`);
  const pageCount = Number(pageCountMatch[1]);

  const previousPage = page.getByRole('button', { name: 'Previous page' });
  const nextPage = page.getByRole('button', { name: 'Next page' });
  assert(await previousPage.isDisabled(), 'Previous-page navigation should be disabled on page 1.');
  assert(!(await nextPage.isDisabled()), 'Next-page navigation should be enabled on page 1.');

  const visiblePages = page.locator('[data-score-page]:visible');
  await waitForCount(visiblePages, 1, 'Exactly one score page should be visible.');
  const firstPageGeometry = await page.locator('[data-score-page="1"]').evaluate((pageElement) => {
    const bounds = pageElement.getBoundingClientRect();
    const svg = pageElement.querySelector('svg');
    const viewBox = svg?.viewBox.baseVal;
    return {
      width: bounds.width,
      height: bounds.height,
      renderedRatio: bounds.height > 0 ? bounds.width / bounds.height : 0,
      viewBoxRatio: viewBox && viewBox.height > 0 ? viewBox.width / viewBox.height : 0,
      pageRatio: viewBox && viewBox.height > 0
        ? viewBox.width / viewBox.height
        : (bounds.height > 0 ? bounds.width / bounds.height : 0),
    };
  });
  assert(
    firstPageGeometry.width >= 760,
    `The desktop score was shrunk below its natural reading size: ${JSON.stringify(firstPageGeometry)}.`,
  );
  assert(
    firstPageGeometry.pageRatio >= 0.68 && firstPageGeometry.pageRatio <= 0.74,
    `The score page lost its portrait proportions: ${JSON.stringify(firstPageGeometry)}.`,
  );

  const layout = await page.evaluate(() => {
    const score = document.querySelector('main');
    const assistant = document.querySelector('[data-testid="practice-assistant"]');
    const scoreWidth = score?.getBoundingClientRect().width ?? 0;
    const assistantWidth = assistant?.getBoundingClientRect().width ?? 0;
    return {
      scoreWidth,
      assistantWidth,
      scoreFraction: scoreWidth / (scoreWidth + assistantWidth),
      assistantFraction: assistantWidth / (scoreWidth + assistantWidth),
    };
  });
  assert(
    layout.scoreFraction >= 0.57 && layout.scoreFraction <= 0.63
      && layout.assistantFraction >= 0.37 && layout.assistantFraction <= 0.43,
    `Expected an approximately 60/40 score-to-assistant layout, found ${JSON.stringify(layout)}.`,
  );

  const zoomLabel = page.locator('header span').filter({ hasText: /%$/ });
  const initialZoom = Number.parseInt((await zoomLabel.innerText()).trim(), 10);
  const initialRenderZoom = Number(await page.getByTestId('score-pages').getAttribute('data-render-zoom'));
  assert(initialZoom === 100, `Expected the default score size to be labeled 100%, found ${initialZoom}%.`);
  assert(
    Math.abs(initialRenderZoom - 0.7) < 0.001,
    `Expected the 100% baseline to render at OSMD 70%, found ${initialRenderZoom}.`,
  );

  const firstPageMeasureIds = await page.locator('[data-score-page="1"] g.vf-measure').evaluateAll((nodes) => [
    ...new Set(nodes.map((node) => node.id).filter(Boolean)),
  ]);

  await nextPage.click();
  await page.getByText(`Page 2 of ${pageCount}`, { exact: false }).waitFor();
  await page.locator('[data-score-page="2"] svg').waitFor({ state: 'visible' });
  await waitForCount(visiblePages, 1, 'Page 2 did not become the sole visible score page.');
  assert(!(await previousPage.isDisabled()), 'Previous-page navigation should be enabled on page 2.');

  const secondPageMeasureIds = await page.locator('[data-score-page="2"] g.vf-measure').evaluateAll((nodes) => [
    ...new Set(nodes.map((node) => node.id).filter(Boolean)),
  ]);
  assert(secondPageMeasureIds.length >= 3, 'Could not identify enough rendered measures on page 2.');
  assert(secondPageMeasureIds[0] !== firstPageMeasureIds[0], 'Page 2 repeated the first page of music.');

  async function clickMeasure(id) {
    const pageMeasures = page.locator('[data-score-page="2"] g.vf-measure');
    const targetIndex = await pageMeasures.evaluateAll(
      (nodes, expectedId) => nodes.findIndex((node) => node.id === expectedId),
      id,
    );
    assert(targetIndex >= 0, `Could not find rendered measure ${id}.`);
    const target = pageMeasures.nth(targetIndex);
    await target.scrollIntoViewIfNeeded();
    const box = await target.locator(':scope > path').first().boundingBox();
    assert(box, `Rendered measure ${id} has no clickable bounds.`);
    await page.mouse.click(box.x + box.width / 2, box.y + 10);
  }

  async function clearFromOutside() {
    await desktopAssistant.getByRole('heading', { name: 'Practice Assistant' }).click();
    await assertNoSelection(page, desktopAssistant);
  }

  // Resolve three different source measures even when a piano score renders
  // multiple staff-level SVG groups for the same musical measure.
  const distinctMeasures = [];
  const sourceIndexes = new Set();
  for (const id of secondPageMeasureIds) {
    if (distinctMeasures.length >= 3) break;
    if (await desktopAssistant.locator('[data-selected-measure]').count()) await clearFromOutside();
    await clickMeasure(id);
    const selected = await assertSelectedMeasure(desktopAssistant);
    if (!sourceIndexes.has(selected.index)) {
      sourceIndexes.add(selected.index);
      distinctMeasures.push({ ...selected, id });
    }
  }
  assert(distinctMeasures.length === 3, 'Could not resolve three distinct source measures on page 2.');
  await clearFromOutside();
  const [measureA, measureB, measureC] = distinctMeasures;

  // Adjacent measures replace the selection and its full-staff highlight.
  await clickMeasure(measureA.id);
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  await assertOneHighlight(page, 2);
  await clickMeasure(measureB.id);
  await assertSelectedMeasure(desktopAssistant, measureB.index);
  await assertOneHighlight(page, 2);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await assertOneHighlight(page, 2);
  await previousPage.click();
  await nextPage.click();
  await assertOneHighlight(page, 2);
  await page.getByRole('button', { name: 'Reset zoom' }).click();

  // Probe just outside and inside the highlighted staff boundaries.
  for (const edge of ['top', 'bottom', 'left']) {
    await clearFromOutside();
    await clickMeasure(measureA.id);
    const highlight = page.locator('[data-score-page="2"] [data-measure-highlight]');
    await highlight.scrollIntoViewIfNeeded();
    const box = await highlight.boundingBox();
    assert(box && box.height > 0 && box.width > 0, 'Highlight has no bounds.');
    const x = edge === 'left' ? box.x - 2 : box.x + box.width / 2;
    const y = edge === 'top' ? box.y - 2 : edge === 'bottom' ? box.y + box.height + 2 : box.y + box.height / 2;
    await page.mouse.click(x, y);
    await assertNoSelection(page, desktopAssistant);
    await page.mouse.click(box.x + box.width / 2, box.y + (edge === 'bottom' ? box.height - 2 : 2));
    await assertSelectedMeasure(desktopAssistant, measureA.index);
  }
  await clearFromOutside();

  // Any non-measure click clears selection.
  await clickMeasure(measureA.id);
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  await clearFromOutside();

  // Zooming, scrolling, and page navigation preserve the single logical selection.
  await clickMeasure(measureA.id);
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByText(`${initialZoom + 10}%`, { exact: true }).waitFor();
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  await assertOneHighlight(page, 2);

  const scoreViewport = page.locator('main');
  const scrollState = await scoreViewport.evaluate((element) => {
    const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
    element.scrollTop = Math.min(100, maxScrollTop);
    return {
      overflowY: getComputedStyle(element).overflowY,
      scrollTop: element.scrollTop,
      maxScrollTop,
    };
  });
  assert(scrollState.overflowY === 'auto', `The score viewport is not scrollable: ${JSON.stringify(scrollState)}.`);
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  await assertOneHighlight(page, 2);

  await page.getByRole('button', { name: 'Reset zoom' }).click();
  await page.getByText(`${initialZoom}%`, { exact: true }).waitFor();
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  await assertOneHighlight(page, 2);

  await previousPage.click();
  await page.locator('[data-score-page="1"] svg').waitFor({ state: 'visible' });
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  await nextPage.click();
  await page.locator('[data-score-page="2"] svg').waitFor({ state: 'visible' });
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  await assertOneHighlight(page, 2);
  assert(aiMocks.analysisRequestCount === 0, 'Selecting, zooming, or navigating triggered AI analysis implicitly.');

  // Pointer-down captures the intended measure before the Analyze button's
  // document-level click clears the visual selection.
  const baselinePlan = aiMocks.queueAnalysis(measureA);
  await desktopAssistant.getByRole('button', { name: 'Analyze Measure' }).click();
  const baselineRequest = await baselinePlan.started;
  assertRequestMatchesSelection(baselineRequest, measureA);
  await assertNoSelection(page, desktopAssistant);
  await desktopAssistant.getByText(`Analyzing measure ${measureA.label}`, { exact: true }).waitFor();

  // Re-selecting the same in-flight measure disables duplicate submission;
  // deselecting it does not cancel the request.
  await clickMeasure(measureA.id);
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  const duplicateButton = desktopAssistant.getByRole('button', { name: /Analysis in progress/ });
  assert(await duplicateButton.isDisabled(), 'An in-flight measure could be submitted twice.');
  assert(aiMocks.analysisRequestCount === 1, 'A duplicate analysis request was sent.');
  await clearFromOutside();

  baselinePlan.succeed('Baseline');
  await baselinePlan.completed;
  const baselineNotation = await assertAnalysis(desktopAssistant, 'Baseline', measureA);
  await waitForCount(page.locator('[data-testid="measure-analysis"]:visible'), 1, 'Only one analysis panel should be visible.');

  // A completed analysis remains after a later selection and outside-click deselection.
  await clickMeasure(measureA.id);
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  await assertAnalysis(desktopAssistant, 'Baseline', measureA);
  await clearFromOutside();
  await assertAnalysis(desktopAssistant, 'Baseline', measureA);

  // Changing selection, loading and failure all preserve the displayed result.
  await clickMeasure(measureB.id);
  await assertSelectedMeasure(desktopAssistant, measureB.index);
  await assertAnalysis(desktopAssistant, 'Baseline', measureA);
  const failurePlan = aiMocks.queueAnalysis(measureB);
  await desktopAssistant.getByRole('button', { name: 'Analyze Measure' }).click();
  const failureRequest = await failurePlan.started;
  assertRequestMatchesSelection(failureRequest, measureB);
  await desktopAssistant.getByText(`Analyzing measure ${measureB.label}`, { exact: true }).waitFor();
  await assertAnalysis(desktopAssistant, 'Baseline', measureA);
  failurePlan.fail(429, 'OPENAI_RATE_LIMITED', 'Mocked rate limit.', '17');
  await failurePlan.completed;
  const failureAlert = desktopAssistant.getByRole('alert');
  await failureAlert.getByText('Your exercises are unchanged', { exact: true }).waitFor();
  await failureAlert.getByText(/request limit was reached.*17 seconds/i).waitFor();
  await assertAnalysis(desktopAssistant, 'Baseline', measureA);

  // Only the newest selection may receive results from overlapping requests.
  await clickMeasure(measureB.id);
  const stalePlan = aiMocks.queueAnalysis(measureB);
  await desktopAssistant.getByRole('button', { name: 'Analyze Measure' }).click();
  const staleRequest = await stalePlan.started;
  assertRequestMatchesSelection(staleRequest, measureB);
  await desktopAssistant.getByText(`Analyzing measure ${measureB.label}`, { exact: true }).waitFor();
  await assertAnalysis(desktopAssistant, 'Baseline', measureA);

  await clickMeasure(measureC.id);
  await assertSelectedMeasure(desktopAssistant, measureC.index);
  const newestPlan = aiMocks.queueAnalysis(measureC);
  await desktopAssistant.getByRole('button', { name: 'Analyze Measure' }).click();
  const newestRequest = await newestPlan.started;
  assertRequestMatchesSelection(newestRequest, measureC);
  await assertNoSelection(page, desktopAssistant);
  await desktopAssistant.getByText(`Analyzing measure ${measureC.label}`, { exact: true }).waitFor();
  await assertAnalysis(desktopAssistant, 'Baseline', measureA);

  newestPlan.succeed('Newest');
  await newestPlan.completed;
  const newestNotation = await assertAnalysis(desktopAssistant, 'Newest', measureC);
  assert(
    JSON.stringify(newestNotation) !== JSON.stringify(baselineNotation),
    'The new analysis did not replace the previous exercise notation.',
  );
  await waitForCount(desktopAssistant.getByText('Baseline technical analysis', { exact: false }), 0, 'The old analysis was not replaced.');
  await waitForCount(desktopAssistant.getByRole('alert'), 0, 'A successful request did not clear the prior error.');

  stalePlan.succeed('Stale');
  await stalePlan.completed;
  await page.waitForTimeout(150);
  const notationAfterStaleResponse = await assertAnalysis(desktopAssistant, 'Newest', measureC);
  assert(
    JSON.stringify(notationAfterStaleResponse) === JSON.stringify(newestNotation),
    'A stale response replaced the newest exercise notation.',
  );
  await waitForCount(desktopAssistant.getByText('Stale technical analysis', { exact: false }), 0, 'A stale response overwrote the newest analysis.');
  assert(aiMocks.analysisRequestCount === 4, `Expected four controlled analysis requests, found ${aiMocks.analysisRequestCount}.`);
  assert(aiMocks.queuedAnalysisCount === 0, 'A mocked analysis response was queued but never requested.');
  assert(aiMocks.unexpectedRequests.length === 0, aiMocks.unexpectedRequests.join('\n'));
  assert(expectedRateLimitConsoleErrors <= 1, 'More than one rate-limited resource request reached the browser.');

  // More exercises uses the displayed measure even when another measure is highlighted.
  await clickMeasure(measureA.id);
  const moreFailure = aiMocks.queueAnalysis(measureC);
  await desktopAssistant.getByRole('button', { name: 'Give More Exercises', exact: true }).click();
  const moreFailureRequest = await moreFailure.started;
  assertRequestMatchesSelection(moreFailureRequest, measureC);
  assert(moreFailureRequest.body.previousAnalysisId?.endsWith('000000000004'), 'The displayed analysis history was not sent.');
  assert(await desktopAssistant.getByRole('button', { name: 'Preparing new exercises…', exact: true }).isDisabled(), 'More exercises allowed duplicate clicks.');
  await assertAnalysis(desktopAssistant, 'Newest', measureC);
  moreFailure.fail(502, 'EXERCISES_REPEATED', 'The AI repeated an earlier exercise. Please try again.');
  await moreFailure.completed;
  await desktopAssistant.getByRole('alert').getByText(/repeated an earlier exercise/).waitFor();
  await assertAnalysis(desktopAssistant, 'Newest', measureC);

  const moreSuccess = aiMocks.queueAnalysis(measureC);
  await desktopAssistant.getByRole('button', { name: 'Give More Exercises', exact: true }).click();
  const moreRequest = await moreSuccess.started;
  assertRequestMatchesSelection(moreRequest, measureC);
  assert(moreRequest.body.previousAnalysisId === moreFailureRequest.body.previousAnalysisId, 'A failed request consumed the exercise history.');
  moreSuccess.succeed('More');
  await moreSuccess.completed;
  const moreNotation = await assertAnalysis(desktopAssistant, 'More', measureC, 'Newest', 1);
  assert(JSON.stringify(moreNotation) !== JSON.stringify(newestNotation), 'More exercises did not generate new notation.');
  await assertAnalysis(desktopAssistant, 'Newest', measureC);
  await waitForCount(desktopAssistant.getByTestId('exercise-set'), 2, 'The new pair was not appended as a second set.');
  await waitForCount(desktopAssistant.getByTestId('practice-exercise'), 4, 'Earlier exercises were deleted.');
  await waitForCount(desktopAssistant.getByRole('alert'), 0, 'More exercises did not clear the error.');
  assert(aiMocks.analysisRequestCount === 6, 'More exercises triggered an unexpected number of requests.');

  // Analyze a replacement measure, append to its history, then clean it.
  await clearFromOutside();
  await clickMeasure(measureA.id);
  await clickMeasure(measureB.id);
  const pair = [measureB];
  const pairPlan = aiMocks.queueAnalysis(pair);
  await desktopAssistant.getByRole('button', { name: 'Analyze Measure', exact: true }).click();
  assertRequestMatchesSelection(await pairPlan.started, pair);
  pairPlan.succeed('Pair');
  await pairPlan.completed;
  await assertAnalysis(desktopAssistant, 'Pair', pair);
  await waitForCount(desktopAssistant.getByTestId('exercise-set'), 1, 'The range inherited an unrelated history.');

  const pairMore = aiMocks.queueAnalysis(pair);
  await desktopAssistant.getByRole('button', { name: 'Give More Exercises', exact: true }).click();
  const pairMoreRequest = await pairMore.started;
  assertRequestMatchesSelection(pairMoreRequest, pair);
  assert(await desktopAssistant.getByRole('button', { name: 'Clean exercises', exact: true }).isDisabled(), 'Cleaning was allowed while a set was still loading.');
  pairMore.succeed('PairMore');
  await pairMore.completed;
  await assertAnalysis(desktopAssistant, 'PairMore', pair, 'Pair', 1);
  await assertAnalysis(desktopAssistant, 'Pair', pair);

  await desktopAssistant.getByRole('button', { name: 'Clean exercises', exact: true }).click();
  await waitForCount(desktopAssistant.getByTestId('exercise-set'), 0, 'Cleaning left old sets on screen.');
  await waitForCount(desktopAssistant.getByTestId('exercise-notation'), 0, 'Cleaning left notation mounted.');
  await desktopAssistant.getByTestId('measure-feedback').getByText(analysisText('Pair', measureB.label), { exact: true }).waitFor();
  const freshPlan = aiMocks.queueAnalysis(pair);
  await desktopAssistant.getByRole('button', { name: 'Generate Exercises', exact: true }).click();
  const freshRequest = await freshPlan.started;
  assertRequestMatchesSelection(freshRequest, pair);
  assert(freshRequest.body.previousAnalysisId?.endsWith('000000000008'), 'Cleaning discarded the generation history.');
  assert(freshRequest.body.generationSessionId === pairMoreRequest.body.generationSessionId, 'Cleaning changed the generation session.');
  freshPlan.succeed('Fresh');
  await freshPlan.completed;
  await assertAnalysis(desktopAssistant, 'Fresh', pair, 'Pair');
  await waitForCount(desktopAssistant.getByTestId('exercise-set'), 1, 'New generation did not restart at set one.');

  await clickMeasure(measureC.id);
  await assertAnalysis(desktopAssistant, 'Fresh', pair, 'Pair');
  const revisitedPlan = aiMocks.queueAnalysis(measureC);
  await desktopAssistant.getByRole('button', { name: 'Analyze Measure', exact: true }).click();
  const revisitedRequest = await revisitedPlan.started;
  assert(revisitedRequest.body.previousAnalysisId === undefined, 'Revisiting a selection reused its old history.');
  assert(revisitedRequest.body.generationSessionId !== newestRequest.body.generationSessionId, 'Revisiting a measure reused its old session.');
  revisitedPlan.succeed('Revisited');
  await revisitedPlan.completed;
  await assertAnalysis(desktopAssistant, 'Revisited', measureC);
  await waitForCount(desktopAssistant.getByTestId('exercise-set'), 1, 'Revisiting a selection did not start at Set 1.');
  assert(aiMocks.analysisRequestCount === 10, 'Revisiting a selection did not start fresh.');

  // Analyze also continues retained history after clearing a single measure.
  await desktopAssistant.getByRole('button', { name: 'Clean exercises', exact: true }).click();
  await clickMeasure(measureC.id);
  const analyzeAgainPlan = aiMocks.queueAnalysis(measureC);
  await desktopAssistant.getByRole('button', { name: 'Analyze Measure', exact: true }).click();
  const analyzeAgainRequest = await analyzeAgainPlan.started;
  assert(analyzeAgainRequest.body.previousAnalysisId?.endsWith('000000000010'), 'Analyze lost the cleared exercises history.');
  assert(analyzeAgainRequest.body.generationSessionId === revisitedRequest.body.generationSessionId, 'Analyze restarted the same selection.');
  analyzeAgainPlan.succeed('AnalyzeAgain');
  await analyzeAgainPlan.completed;
  await assertAnalysis(desktopAssistant, 'AnalyzeAgain', measureC, 'Revisited');
  await waitForCount(desktopAssistant.getByTestId('exercise-set'), 1, 'Analyze restored hidden exercise sets.');

  // Selection changes do not cancel a requested analysis or its history.
  const oldSessionPlan = aiMocks.queueAnalysis(measureC);
  await desktopAssistant.getByRole('button', { name: 'Give More Exercises', exact: true }).click();
  await oldSessionPlan.started;
  await clickMeasure(measureA.id);
  await clearFromOutside();
  await clickMeasure(measureC.id);
  assert(await desktopAssistant.getByRole('button', { name: /Analysis in progress/ }).isDisabled(), 'Selection changes allowed a duplicate request.');
  await clickMeasure(measureA.id);
  oldSessionPlan.succeed('Continued', { exerciseCount: 1, hasMoreExercises: false });
  await oldSessionPlan.completed;
  await assertAnalysis(desktopAssistant, 'Continued', measureC, 'Revisited', 1, 1);
  await assertSelectedMeasure(desktopAssistant, measureA.index);
  const moreButton = desktopAssistant.getByRole('button', { name: 'Give More Exercises', exact: true });
  await waitForCount(moreButton, 0, 'The last exercise should hide Give More Exercises.');
  await desktopAssistant.getByRole('button', { name: 'Clean exercises', exact: true }).click();
  await waitForCount(desktopAssistant.getByTestId('exercise-set'), 0, 'The final set was not cleared.');
  await waitForCount(desktopAssistant.getByRole('button', { name: 'Generate Exercises', exact: true }), 0, 'Cleaning must preserve exhaustion.');
  const newMeasurePlan = aiMocks.queueAnalysis(measureA);
  await desktopAssistant.getByRole('button', { name: 'Analyze Measure', exact: true }).click();
  assert((await newMeasurePlan.started).body.previousAnalysisId === undefined, 'Another measure inherited the exhausted history.');
  await waitForCount(moreButton, 0, 'The pending analysis should retain the displayed availability.');
  newMeasurePlan.succeed('NewMeasure');
  await newMeasurePlan.completed;
  await assertAnalysis(desktopAssistant, 'NewMeasure', measureA);
  await waitForCount(moreButton, 1, 'A new measure with unused exercises should restore Give More Exercises.');
  assert(aiMocks.unexpectedRequests.length === 0, aiMocks.unexpectedRequests.join('\n'));

  await page.screenshot({ path: path.resolve('.cache/viewer.png'), fullPage: false });

  await page.getByRole('button', { name: /Back to library/i }).click();
  await assertLibraryVisible(page, discoveredScores);
  await waitForCount(page.locator('[data-score-page]'), 0, 'Back to Library left the score viewer mounted.');
  await page.screenshot({ path: path.resolve('.cache/library.png'), fullPage: true });

  const mobilePage = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  mobilePage.on('pageerror', (mobileError) => browserErrors.push(`mobile pageerror: ${mobileError.message}`));
  mobilePage.on('console', (message) => {
    if (message.type() === 'error') browserErrors.push(`mobile console: ${message.text()}`);
  });
  const mobileAiMocks = await installAiMocks(mobilePage);
  await mobilePage.goto(baseUrl, { waitUntil: 'networkidle' });
  await assertLibraryVisible(mobilePage, discoveredScores);
  await openScoreFromLibrary(mobilePage, primaryScore);
  await mobilePage.locator('[data-score-page="1"] svg').waitFor({ state: 'visible', timeout: 120_000 });
  const mobileLayout = await mobilePage.evaluate(() => {
    const header = document.querySelector('header');
    const main = document.querySelector('main');
    const scorePage = document.querySelector('[data-score-page="1"]');
    const svg = scorePage?.querySelector('svg');
    const viewBox = svg?.viewBox.baseVal;
    if (main) main.scrollLeft = Math.min(120, Math.max(0, main.scrollWidth - main.clientWidth));
    return {
      headerFits: Boolean(header && header.scrollWidth <= header.clientWidth),
      overflowX: main ? getComputedStyle(main).overflowX : '',
      scrollLeft: main?.scrollLeft ?? 0,
      scrollWidth: main?.scrollWidth ?? 0,
      pageWidth: scorePage?.getBoundingClientRect().width ?? 0,
      viewportWidth: main?.clientWidth ?? 0,
      viewBoxRatio: viewBox && viewBox.height > 0 ? viewBox.width / viewBox.height : 0,
      pageRatio: viewBox && viewBox.height > 0
        ? viewBox.width / viewBox.height
        : ((scorePage?.getBoundingClientRect().height ?? 0) > 0
          ? (scorePage?.getBoundingClientRect().width ?? 0) / scorePage.getBoundingClientRect().height
          : 0),
    };
  });
  assert(
    mobileLayout.headerFits,
    `The mobile reader header exceeds its viewport: ${JSON.stringify(mobileLayout)}.`,
  );
  assert(
    mobileLayout.overflowX === 'auto'
      && mobileLayout.scrollWidth > mobileLayout.viewportWidth
      && mobileLayout.pageWidth >= 760
      && mobileLayout.pageWidth > mobileLayout.viewportWidth
      && mobileLayout.scrollLeft > 0,
    `The mobile score was shrunk instead of remaining horizontally scrollable: ${JSON.stringify(mobileLayout)}.`,
  );
  assert(
    mobileLayout.pageRatio >= 0.68 && mobileLayout.pageRatio <= 0.74,
    `The mobile score page lost its portrait proportions: ${JSON.stringify(mobileLayout)}.`,
  );
  await mobilePage.getByRole('button', { name: 'Next page' }).click();
  await mobilePage.locator('[data-score-page="2"] svg').waitFor({ state: 'visible' });
  await mobilePage.waitForFunction(() => (
    document.querySelector('[data-testid="page-indicator"]')?.textContent?.includes('2 of')
  ));
  await mobilePage.getByRole('button', { name: 'Show practice assistant' }).waitFor();
  await mobilePage.screenshot({ path: path.resolve('.cache/viewer-mobile.png'), fullPage: false });
  await mobilePage.getByRole('button', { name: 'Show practice assistant' }).click();
  const mobileAssistant = mobilePage.getByTestId('practice-assistant');
  await waitForCount(mobileAssistant, 1, 'Exactly one mobile Practice Assistant should be mounted.');
  await mobileAssistant.getByRole('heading', { name: 'Practice Assistant' }).waitFor();
  await waitForCount(mobileAssistant.getByRole('button', { name: 'Test AI Connection' }), 0, 'The mobile connection-test button should be removed.');
  const mobileAssistantBounds = await mobileAssistant.boundingBox();
  assert(
    mobileAssistantBounds && mobileAssistantBounds.width <= 390,
    `The mobile assistant exceeds the viewport: ${JSON.stringify(mobileAssistantBounds)}.`,
  );
  assert(mobileAiMocks.unexpectedRequests.length === 0, mobileAiMocks.unexpectedRequests.join('\n'));
  await mobilePage.close();
  await verifyDifficultyFlow(browser, primaryScore);

  if (browserErrors.length > 0) {
    throw new Error(`Browser errors detected:\n${browserErrors.join('\n')}`);
  }

  console.log(JSON.stringify({
    ok: true,
    score: SCORE_TITLE,
    renderedStaffMeasures: measureCount,
    pages: pageCount,
    layout: {
      scorePercent: Math.round(layout.scoreFraction * 100),
      assistantPercent: Math.round(layout.assistantFraction * 100),
    },
    analyzedMeasures: [measureA.label, measureB.label, measureC.label],
    mockedAnalysisRequests: aiMocks.analysisRequestCount,
    verified: [
      'library-first homepage',
      'all discovered score cards',
      'library refresh request',
      'Czerny 1, Czerny 49, and Czerny 50 opening',
      'Back to Library navigation',
      '70%-rendered 100% zoom baseline',
      'connection panel removed without background connection checks',
      'single-measure selection and staff-bounded hit testing',
      'outside-click deselection',
      'zoom and navigation preservation',
      'analyze intent capture',
      'analysis persistence',
      'failure preservation',
      'newest-response replacement',
      'stale-response suppression',
      'exactly two complete exercises',
      'more exercises for the displayed measure',
      'exercise history sent on replacements',
      'new exercises preserve feedback and append sets of two',
      'final single exercise renders, exhaustion hides the button, and a new measure restores it',
      'clean exercises preserves history and hides earlier sets',
      'selection preserves results and history until successful replacement',
      'two OSMD-rendered exercise scores',
      'OSMD-rendered shared exercise beams',
      'OSMD-rendered exercise boundary barline',
      'responsive mobile layout',
      'optional difficulty panel and scoped difficulty history',
      'skill and practice descriptions under each exercise',
    ],
    screenshots: ['.cache/library.png', '.cache/viewer.png', '.cache/viewer-mobile.png'],
  }, null, 2));
} finally {
  await browser.close();
}
