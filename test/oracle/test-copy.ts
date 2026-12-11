// Test copies of a model: every decision id (Operaton's decision key), every reference to one
// and the definitions id get a suffix, so a copy deploys beside the original without becoming a
// version of it. Decision names and variable names stay, so every FEEL expression reads the same
// and a result carries the same variable names.
//
// The recorder always deploys copies. Pointed at a shared local engine (the PA's on port 8081,
// whose dev server evaluates the newest `pa_prognose_2026`), it never replaces a real model.
// The same approach as open-regels/pa, api/test/dmn/testkopie.js.

export const TEST_SUFFIX = '_ere';

/**
 * The suffix for the copy of one model. Decision keys are global in Operaton, and generated
 * models share theirs (s001, s002, … in every snippet model): with one suffix for all, a key
 * would evaluate whichever model was deployed last.
 */
export function modelSuffix(model: string): string {
  return `${TEST_SUFFIX}_${model.replace(/\.dmn$/, '').replace(/[^\w-]/g, '_')}`;
}

const DECISION = /<((?:[\w-]+:)?decision)(\s[^>]*?)?\sid="([^"]+)"/g;
const DEFINITIONS = /<((?:[\w-]+:)?definitions)(\s[^>]*?)?\sid="([^"]+)"/;

/** The ids of the model's decisions, in document order. */
export function decisionIds(xml: string): string[] {
  return [...xml.matchAll(DECISION)].map((match) => match[3] as string);
}

/** The model with every decision id, every reference to one and the definitions id suffixed. */
export function testCopy(xml: string, suffix: string = TEST_SUFFIX): string {
  const ids = decisionIds(xml);
  if (ids.length === 0) throw new Error('The model has no decisions to rename');
  const renamed = new Set(ids);
  return xml
    .replace(DEFINITIONS, (_, tag: string, attrs = '', id: string) => {
      return `<${tag}${attrs} id="${id}${suffix}"`;
    })
    .replace(DECISION, (_, tag: string, attrs = '', id: string) => {
      return `<${tag}${attrs} id="${id}${suffix}"`;
    })
    .replace(/href="#([^"]+)"/g, (whole, id: string) =>
      renamed.has(id) ? `href="#${id}${suffix}"` : whole
    );
}

/**
 * The engine's text with the suffix taken off the decision ids, so an error message recorded
 * from a copy names the decision as the model does.
 */
export function withoutSuffix(text: string, ids: string[], suffix: string = TEST_SUFFIX): string {
  // Longest first, so an id that ends another id's suffixed form is never cut short.
  const sorted = [...ids].sort((a, b) => b.length - a.length);
  let result = text;
  for (const id of sorted) result = result.replaceAll(`${id}${suffix}`, id);
  return result;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/**
 * The engine's text without what differs between deployments: a decision definition id
 * `key:version:uuid` becomes the key, so a message recorded on one engine matches another's.
 * Where that id would pass 64 characters Operaton uses the bare uuid; that becomes `key`, the
 * key of the decision evaluated.
 */
export function withoutDefinitionIds(text: string, key?: string): string {
  const keyed = text.replace(new RegExp(`\\b([\\w-]+):\\d+:${UUID}\\b`, 'g'), '$1');
  return key === undefined ? keyed : keyed.replace(new RegExp(`\\b${UUID}\\b`, 'g'), () => key);
}
