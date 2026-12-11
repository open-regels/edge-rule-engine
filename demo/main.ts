// The demo page: load a model, give variables, evaluate a decision in a Web Worker, and show the
// result and the warnings. Everything shown is set as text, never as HTML: a model is untrusted.
import exampleCase from '../test/fixtures/cases/pa_prognose_2026/bram.json';
import exampleModel from '../test/fixtures/models/pa_prognose_2026.dmn?raw';
import { dmnWorker, type ModelInfo } from '../src/worker-client.ts';

const EXAMPLE_DECISION = 'pa_prognose_2026';

const engine = dmnWorker(
  new Worker(new URL('./dmn.worker.ts', import.meta.url), { type: 'module' })
);

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const modelFile = element<HTMLInputElement>('model-file');
const modelExample = element<HTMLButtonElement>('model-example');
const modelInfo = element<HTMLParagraphElement>('model-info');
const decision = element<HTMLSelectElement>('decision');
const variables = element<HTMLTextAreaElement>('variables');
const evaluate = element<HTMLButtonElement>('evaluate');
const timing = element<HTMLSpanElement>('timing');
const result = element<HTMLPreElement>('result');
const warnings = element<HTMLUListElement>('warnings');

let model: ModelInfo | undefined;

type Mode = 'plain' | 'rest';
const mode = (): Mode =>
  (document.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value ??
    'plain') as Mode;

/** The example's variables: the fixture keeps them typed for the REST API. */
const exampleVariables = (as: Mode) =>
  Object.fromEntries(
    Object.entries(exampleCase.variables).map(([name, { type, value }]) => [
      name,
      as === 'plain' ? value : { type, value: JSON.stringify(value) },
    ])
  );

const exampleText = (as: Mode) => JSON.stringify(exampleVariables(as), null, 2);

async function load(xml: string, source: string, preferred?: string) {
  modelInfo.textContent = `Loading ${source}…`;
  evaluate.disabled = true;
  try {
    if (model) await engine.unload(model);
    model = await engine.load(xml);
    modelInfo.textContent = `${source}: model '${model.name ?? model.key}', ${model.decisions.length} decisions.`;
    decision.replaceChildren(
      ...model.decisions.map(({ key, name }) => new Option(name ? `${name} (${key})` : key, key))
    );
    if (preferred) decision.value = preferred;
    evaluate.disabled = false;
  } catch (error) {
    model = undefined;
    decision.replaceChildren();
    modelInfo.textContent = `${source} cannot be evaluated: ${describe(error)}`;
  }
}

async function run() {
  if (!model) return;
  let input: unknown;
  try {
    input = JSON.parse(variables.value || '{}');
  } catch (error) {
    show(`The variables are not JSON: ${describe(error)}`, []);
    return;
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    show('The variables are a JSON object: a name for each variable.', []);
    return;
  }
  const start = performance.now();
  try {
    if (mode() === 'rest') {
      const response = await engine.evaluateRest(model, decision.value, input as never);
      show(JSON.stringify(response, null, 2), []);
    } else {
      const answer = await engine.evaluate(model, decision.value, input as Record<string, unknown>);
      show(
        JSON.stringify(answer.resultList, null, 2),
        answer.failures.flatMap(({ decision: key, failures }) =>
          failures.map(({ type, message }) => `${key}: ${type}: ${message}`)
        )
      );
    }
  } catch (error) {
    show(describe(error), []);
  }
  timing.textContent = `${(performance.now() - start).toFixed(1)} ms, in the worker and back`;
}

function show(text: string, lines: string[]) {
  result.textContent = text;
  warnings.replaceChildren(
    ...(lines.length > 0 ? lines : ['None.']).map((line) => {
      const item = document.createElement('li');
      item.textContent = line;
      return item;
    })
  );
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

modelFile.addEventListener('change', async () => {
  const file = modelFile.files?.[0];
  if (file) await load(await file.text(), file.name);
});
modelExample.addEventListener('click', () => useExample());
evaluate.addEventListener('click', () => void run());
for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
  radio.addEventListener('change', () => {
    // Switching mode rewrites the example's variables while they are untouched; others stay.
    const before: Mode = mode() === 'rest' ? 'plain' : 'rest';
    if (variables.value === exampleText(before)) variables.value = exampleText(mode());
  });
}

async function useExample() {
  modelFile.value = '';
  variables.value = exampleText(mode());
  await load(exampleModel, 'pa_prognose_2026.dmn', EXAMPLE_DECISION);
}

void useExample();
