// Ports the DMN TCK's decision-table test cases to fixtures: each model to
// test/fixtures/models/tck-<name>.dmn, each test case to test/fixtures/cases/tck/<name>/<id>.json.
// The fixtures get Operaton's answers when recorded (npm run fixtures:record -- tck/), not the
// TCK's: the TCK states what the DMN specification gives, and Operaton departs from it.
//
//   git clone https://github.com/dmn-tck/tck /tmp/dmn-tck
//   git -C /tmp/dmn-tck checkout ce9dbb4fd378cd5e07f38282dd32ad253b22d940
//   node scripts/port-dmn-tck.mjs /tmp/dmn-tck
//
// The DMN TCK is licensed under the Apache License 2.0 (test/fixtures/LICENSE-dmn-tck.txt). Each
// model is changed in one way, which its first comment states: every decision gets
// camunda:historyTimeToLive, without which Operaton refuses to deploy it. A test case with an
// input the REST API cannot pass (a date, a time or a duration) is left out.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { format, resolveConfig } from 'prettier';

import { parseXml } from '../src/dmn/xml.ts';

const TCK_COMMIT = 'ce9dbb4fd378cd5e07f38282dd32ad253b22d940';

// The TCK's cases whose models hold only what Operaton evaluates: decision tables and literal
// expressions, without business knowledge models, boxed contexts or imports. Left out: the models
// with a PRIORITY or OUTPUT ORDER table (0006, 0007, 0110, 0113, 0118, level 3's 0017), which
// Operaton refuses to deploy, as this engine does (src/dmn/model.test.ts); and level 3's 0036,
// whose every test case has a date as input.
const CASES = [
  'compliance-level-2/0004-simpletable-U',
  'compliance-level-2/0005-simpletable-A',
  'compliance-level-2/0010-multi-output-U',
  'compliance-level-2/0108-first-hitpolicy',
  'compliance-level-2/0109-ruleOrder-hitpolicy',
  'compliance-level-2/0111-first-hitpolicy-singleoutputcol',
  'compliance-level-2/0112-ruleOrder-hitpolicy-singleinoutcol',
  'compliance-level-2/0114-min-collect-hitpolicy',
  'compliance-level-2/0115-sum-collect-hitpolicy',
  'compliance-level-2/0116-count-collect-hitpolicy',
  'compliance-level-2/0117-multi-any-hitpolicy',
  'compliance-level-2/0119-multi-collect-hitpolicy',
  'compliance-level-3/0008-listGen',
  'compliance-level-3/0020-vacation-days',
  'compliance-level-3/0039-dt-list-semantics',
];

const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
const CAMUNDA = 'http://camunda.org/schema/1.0/dmn';

class Skip extends Error {}

const [tck] = process.argv.slice(2);
if (!tck) {
  console.error('Usage: node scripts/port-dmn-tck.mjs <a checkout of github.com/dmn-tck/tck>');
  process.exit(2);
}

const root = new URL('..', import.meta.url).pathname;
const modelsDir = join(root, 'test/fixtures/models');
const casesDir = join(root, 'test/fixtures/cases/tck');
const prettier = await resolveConfig(join(casesDir, 'x.json'));
rmSync(casesDir, { recursive: true, force: true });
for (const file of readdirSync(modelsDir)) {
  if (file.startsWith('tck-')) rmSync(join(modelsDir, file));
}

const left = [];
let written = 0;
for (const path of CASES) {
  const dir = join(tck, 'TestCases', path);
  const name = path.split('/')[1];
  const files = readdirSync(dir);
  const modelFile = files.find((f) => f.endsWith('.dmn'));
  if (!modelFile) throw new Error(`${path} has no model`);
  writeFileSync(
    join(modelsDir, `tck-${name}.dmn`),
    operatonCopy(readFileSync(join(dir, modelFile), 'utf8'), path)
  );

  for (const testFile of files.filter((f) => /-test-\d+\.xml$/.test(f)).sort()) {
    const testCases = parseXml(readFileSync(join(dir, testFile), 'utf8'));
    const suffix = testFile.match(/-test-(\d+)\.xml$/)[1];
    for (const testCase of children(testCases, 'testCase')) {
      const id = testCase.attributes.get('id');
      try {
        if ((testCase.attributes.get('invocableName') ?? '') !== '')
          throw new Skip('an invocation');
        const variables = Object.fromEntries(
          children(testCase, 'inputNode').map((node) => [
            node.attributes.get('name'),
            variable(node),
          ])
        );
        const fixture = {
          description: `DMN TCK ${path}, ${testFile}, test case ${id}${describe(testCase)}`,
          origin: `https://github.com/dmn-tck/tck/blob/${TCK_COMMIT}/TestCases/${path}/${testFile}`,
          model: `tck-${name}.dmn`,
          decisions: ['*'],
          variables,
        };
        const target = join(casesDir, name, `${suffix}-${id}.json`);
        mkdirSync(join(casesDir, name), { recursive: true });
        writeFileSync(
          target,
          await format(JSON.stringify(fixture), { ...prettier, parser: 'json' })
        );
        written += 1;
      } catch (error) {
        if (!(error instanceof Skip)) throw error;
        left.push(`${path}/${testFile} ${id}: ${error.message}`);
      }
    }
  }
}

console.log(`${CASES.length} models, ${written} test cases written.`);
if (left.length > 0) console.log(`Left out:\n  ${left.join('\n  ')}`);

/** The model with camunda:historyTimeToLive on every decision, and a comment saying so. */
function operatonCopy(xml, path) {
  const comment =
    `<!-- From the DMN TCK, https://github.com/dmn-tck/tck/tree/${TCK_COMMIT}/TestCases/${path}` +
    ` (Apache License 2.0, test/fixtures/LICENSE-dmn-tck.txt). Changed: camunda:historyTimeToLive` +
    ` added to every decision, which Operaton needs to deploy it. -->`;
  let copy = xml.replace(/^\uFEFF/, '');
  copy = copy.replace(
    /^(<\?xml[^>]*\?>\s*)?/,
    (declaration) => `${declaration.trimEnd()}\n${comment}\n`
  );
  copy = copy.replace(/<((?:[\w-]+:)?definitions)\b/, (whole) =>
    copy.includes(`"${CAMUNDA}"`) ? whole : `${whole} xmlns:camunda="${CAMUNDA}"`
  );
  const prefix = copy.match(new RegExp(`xmlns:([\\w-]+)="${CAMUNDA}"`))[1];
  return copy.replace(
    /<((?:[\w-]+:)?decision)(\s)/g,
    (_, tag, space) => `<${tag} ${prefix}:historyTimeToLive="1"${space}`
  );
}

function children(element, name) {
  return element.children.filter((child) => child.name === name);
}

function describe(testCase) {
  const description = children(testCase, 'description')[0]?.text.trim();
  return description ? `: ${description.replace(/\s+/g, ' ')}` : '.';
}

/** An input node as a REST variable: a simple value as itself, a context or a list as Json. */
function variable(node) {
  const [value] = children(node, 'value');
  if (value && !isNil(value)) {
    const simple = simpleValue(value);
    return { type: restType(value, simple), value: simple };
  }
  if (value) return { type: 'Null', value: null };
  return { type: 'Json', value: json(node) };
}

function restType(value, simple) {
  if (typeof simple === 'string') return 'String';
  if (typeof simple === 'boolean') return 'Boolean';
  const xsdType = value.qualifiedAttributes.get(`{${XSI}}type`);
  if (xsdType?.endsWith('double') || !Number.isInteger(simple)) return 'Double';
  return Math.abs(simple) <= 2 ** 31 - 1 ? 'Integer' : 'Long';
}

/** A value, a context (components) or a list, as JSON. */
function json(element) {
  const [value] = children(element, 'value');
  if (value) return isNil(value) ? null : simpleValue(value);
  const [list] = children(element, 'list');
  if (list) return children(list, 'item').map(json);
  const components = children(element, 'component');
  if (components.length > 0) {
    return Object.fromEntries(components.map((c) => [c.attributes.get('name'), json(c)]));
  }
  if (isNil(element)) return null;
  throw new Skip('a value without a value, list or components');
}

function isNil(element) {
  return element.qualifiedAttributes.get(`{${XSI}}nil`) === 'true';
}

function simpleValue(value) {
  const xsdType = (value.qualifiedAttributes.get(`{${XSI}}type`) ?? 'xsd:string').replace(
    /^\w+:/,
    ''
  );
  const text = value.text;
  switch (xsdType) {
    case 'string':
      return text;
    case 'boolean':
      return text.trim() === 'true';
    case 'decimal':
    case 'double':
    case 'integer':
    case 'int':
    case 'long': {
      const n = Number(text);
      if (!Number.isFinite(n)) throw new Skip(`the number ${text}`);
      if (
        String(n) !== text.trim().replace(/^\+/, '') &&
        Number.isInteger(n) &&
        !Number.isSafeInteger(n)
      ) {
        throw new Skip(`the number ${text}, beyond a double`);
      }
      return n;
    }
    default:
      throw new Skip(`a value of type xsd:${xsdType}`);
  }
}
