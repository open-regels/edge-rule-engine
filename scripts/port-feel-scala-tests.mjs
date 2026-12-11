// Ports feel-scala's own tests to test/feel-scala/cases.json: every assertion that evaluates a
// literal expression or unary test against a literal answer.
//
//   git clone --depth 1 --branch 1.21.1 https://github.com/camunda/feel-scala /tmp/feel-scala
//   node scripts/port-feel-scala-tests.mjs /tmp/feel-scala
//
// feel-scala is licensed under the Apache License 2.0 (test/feel-scala/LICENSE and NOTICE). What
// this script cannot read faithfully, it leaves out and counts by reason: an expression built at
// run time, a variable defined elsewhere in the test, a value of a Java type FEEL has no literal
// for, a matcher other than a result, null or failure.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { format, resolveConfig } from 'prettier';

const FEEL_SCALA_VERSION = '1.21.1';

// The tests of FEEL itself. The others test feel-scala's Java and Scala API: value mappers,
// custom contexts, the script engine, the variable extractor, external Java functions.
const TEST_DIRS = ['impl/interpreter', 'impl/builtin', 'examples'];
const SKIPPED_FILES = new Set([
  'InterpreterBeanExpressionTest.scala', // Java beans as variables
  'InterpreterInterruptionTest.scala', // interrupting an evaluation from another thread
  'ListPerformanceTest.scala', // timing
  'ValComparatorTest.scala', // the comparator's Scala API
  'MyCustomContext.scala',
  'EvaluationErrorMatcher.scala',
]);

class Skip extends Error {}

// ======== a tokenizer for the Scala the tests use ========

function tokenize(text) {
  const tokens = [];
  let i = 0;
  let line = 1;
  const push = (type, value, start) => tokens.push({ type, value, line, start, end: i });
  while (i < text.length) {
    const c = text[i];
    const start = i;
    if (c === '\n') {
      line++;
      i++;
    } else if (/\s/.test(c)) {
      i++;
    } else if (text.startsWith('//', i)) {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      const body = text.slice(i, end + 2);
      line += body.split('\n').length - 1;
      i = end + 2;
    } else if (/[a-z]/.test(c) && /^(s|f|raw)"/.test(text.slice(i, i + 4))) {
      // an interpolated string: built at run time
      const prefix = /^(s|f|raw)/.exec(text.slice(i))[0];
      i += prefix.length;
      const value = readString(text, i);
      line += value.raw.split('\n').length - 1;
      i = value.end;
      push('istr', value.raw, start);
    } else if (c === '"') {
      const value = readString(text, i);
      const startLine = line;
      line += value.raw.split('\n').length - 1;
      i = value.end;
      tokens.push({ type: 'str', value: value.value, line: startLine, start, end: i });
    } else if (c === "'" && /^'(\\.|[^'\\])'/.test(text.slice(i, i + 4))) {
      const m = /^'(\\.|[^'\\])'/.exec(text.slice(i));
      i += m[0].length;
      push('char', m[1], start);
    } else if (/\d/.test(c)) {
      const m = /^\d+(\.\d+)?([eE][+-]?\d+)?[LlDdFf]?/.exec(text.slice(i));
      i += m[0].length;
      push('num', m[0], start);
    } else if (/[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
      i += m[0].length;
      push('ident', m[0], start);
    } else if (c === '`') {
      const end = text.indexOf('`', i + 1);
      const name = text.slice(i + 1, end);
      i = end + 1;
      push('ident', name, start);
    } else {
      const op = ['->', '=>', '==', '!=', '<=', '>=', '&&', '||', '++'].find((o) =>
        text.startsWith(o, i)
      );
      i += op ? op.length : 1;
      push('op', op ?? c, start);
    }
  }
  return tokens;
}

function readString(text, i) {
  if (text.startsWith('"""', i)) {
    let end = text.indexOf('"""', i + 3);
    while (text[end + 3] === '"') end++; // """ab"""" ends at the last three quotes
    const raw = text.slice(i + 3, end);
    // Scala 2.13 still reads unicode escapes in a triple-quoted string.
    const value = raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    );
    return { value, raw, end: end + 3, triple: true };
  }
  let j = i + 1;
  let value = '';
  while (j < text.length && text[j] !== '"') {
    if (text[j] === '\\') {
      const e = text[j + 1];
      if (e === 'u') {
        value += String.fromCharCode(parseInt(text.slice(j + 2, j + 6), 16));
        j += 6;
        continue;
      }
      value += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', "'": "'", '\\': '\\' }[e];
      j += 2;
      continue;
    }
    value += text[j++];
  }
  return { value, raw: text.slice(i + 1, j), end: j + 1 };
}

// ======== a parser for Scala expressions ========

class Parser {
  constructor(tokens, i) {
    this.tokens = tokens;
    this.i = i;
  }
  peek(offset = 0) {
    return this.tokens[this.i + offset];
  }
  next() {
    return this.tokens[this.i++];
  }
  is(type, value) {
    const t = this.peek();
    return t !== undefined && t.type === type && (value === undefined || t.value === value);
  }
  expect(type, value) {
    if (!this.is(type, value)) throw new Skip(`expected ${value ?? type}`);
    return this.next();
  }

  // expr := unary (op unary)*, all binary operators left to right; precedence matters only for
  // `->` (lowest) in the tests.
  expr() {
    let left = this.binary();
    while (this.is('op', '->')) {
      this.next();
      left = { kind: 'pair', key: left, value: this.binary() };
    }
    return left;
  }
  binary() {
    let left = this.unary();
    while (
      (this.is('op') && ['+', '-', '*', '/', '++'].includes(this.peek().value)) ||
      this.is('ident', 'and')
    ) {
      const op = this.next().value;
      left = { kind: 'binary', op, left, right: this.unary() };
    }
    return left;
  }
  unary() {
    if (this.is('op', '-')) {
      this.next();
      return { kind: 'neg', operand: this.unary() };
    }
    return this.postfix();
  }
  postfix() {
    let node = this.primary();
    for (;;) {
      if (this.is('op', '.')) {
        this.next();
        const name = this.expect('ident').value;
        node = { kind: 'member', target: node, name };
      } else if (this.is('op', '(')) {
        node = { kind: 'call', callee: node, args: this.args() };
      } else if (this.is('op', '[')) {
        // a type argument: List[Any]()
        this.skipBalanced('[', ']');
      } else {
        return node;
      }
    }
  }
  primary() {
    const t = this.next();
    if (!t) throw new Skip('unexpected end');
    if (t.type === 'num') return { kind: 'num', value: t.value };
    if (t.type === 'str') return { kind: 'str', value: t.value, triple: false };
    if (t.type === 'istr') throw new Skip('an interpolated string');
    if (t.type === 'char') return { kind: 'str', value: t.value };
    if (t.type === 'ident') return { kind: 'ident', name: t.value };
    if (t.type === 'op' && t.value === '(') {
      const inner = this.expr();
      if (this.is('op', ',')) throw new Skip('a tuple');
      this.expect('op', ')');
      return inner;
    }
    throw new Skip(`unexpected '${t.value}'`);
  }
  args() {
    this.expect('op', '(');
    const args = [];
    while (!this.is('op', ')')) {
      if (this.is('ident') && this.peek(1)?.type === 'op' && this.peek(1).value === '=') {
        const name = this.next().value;
        this.next();
        args.push({ name, value: this.expr() });
      } else {
        args.push({ value: this.expr() });
      }
      if (this.is('op', ',')) this.next();
      else break;
    }
    this.expect('op', ')');
    return args;
  }
  skipBalanced(open, close) {
    let depth = 0;
    do {
      const t = this.next();
      if (!t) throw new Skip('unbalanced');
      if (t.type === 'op' && t.value === open) depth++;
      if (t.type === 'op' && t.value === close) depth--;
    } while (depth > 0);
  }
}

// ======== Scala values as tagged JSON ========
//
// A number is {"n": "1.5"}; a context {"ctx": [[key, value], …]}; a temporal value
// {"t": "date" | "time" | "date and time" | "duration", "v": text}, as its FEEL constructor reads
// it; a range {"range": [startClosed, start, endClosed, end]}; strings, booleans, null and lists
// are themselves.

const name = (node) =>
  node.kind === 'ident'
    ? node.name
    : node.kind === 'member'
      ? `${name(node.target)}.${node.name}`
      : undefined;

/** A string argument, with Scala's stripMargin applied where the test calls it. */
function str(node) {
  if (node.kind === 'str') return node.value;
  if (node.kind === 'member' && node.name === 'stripMargin') {
    return str(node.target)
      .split('\n')
      .map((l) => l.replace(/^\s*\|/, ''))
      .join('\n');
  }
  if (node.kind === 'call' && name(node.callee)?.endsWith('.stripMargin')) {
    return str({ kind: 'member', target: node.callee.target, name: 'stripMargin' });
  }
  if (node.kind === 'binary' && node.op === '+') return str(node.left) + str(node.right);
  throw new Skip('a string built at run time');
}

const one = (node) => {
  if (node.args.length !== 1) throw new Skip('a constructor with several arguments');
  return node.args[0].value;
};

const temporal = (t) => (node) => ({ t, v: str(node) });

const CONSTRUCTORS = {
  // Scala and Java
  BigDecimal: (n) => number(n),
  'java.math.BigDecimal': (n) => number(n),
  'LocalDate.parse': temporal('date'),
  'LocalTime.parse': temporal('time'),
  'OffsetTime.parse': temporal('time'),
  'ZonedTime.parse': temporal('time'),
  'LocalDateTime.parse': temporal('date and time'),
  'ZonedDateTime.parse': temporal('date and time'),
  'OffsetDateTime.parse': temporal('date and time'),
  'Duration.parse': temporal('duration'),
  'Period.parse': temporal('duration'),
  // the test helpers
  date: temporal('date'),
  time: temporal('time'),
  localTime: temporal('time'),
  dateTime: temporal('date and time'),
  localDateTime: temporal('date and time'),
  yearMonthDuration: temporal('duration'),
  dayTimeDuration: temporal('duration'),
  // FEEL values
  ValNumber: (n) => number(n),
  ValString: (n) => str(n),
  ValBoolean: (n) => value(n),
  ValDate: (n) => temporalOf('date', n),
  ValLocalTime: (n) => temporalOf('time', n),
  ValTime: (n) => temporalOf('time', n),
  ValLocalDateTime: (n) => temporalOf('date and time', n),
  ValDateTime: (n) => temporalOf('date and time', n),
  ValYearMonthDuration: (n) => temporalOf('duration', n),
  ValDayTimeDuration: (n) => temporalOf('duration', n),
  ValList: (n) => value(n),
};

function temporalOf(t, node) {
  if (node.kind === 'str') return { t, v: node.value };
  const v = value(node);
  if (v?.t === undefined) throw new Skip('a temporal value of no known form');
  return { t, v: v.v };
}

function number(node) {
  if (node.kind === 'str') return { n: node.value };
  const v = value(node);
  if (v?.n === undefined) throw new Skip('a number of no known form');
  return v;
}

const LISTS = new Set(['List', 'Seq', 'Vector', 'Array', 'java.util.List.of', 'Arrays.asList']);
const MAPS = new Set(['Map', 'java.util.Map.of']);

function value(node) {
  switch (node.kind) {
    case 'num': {
      const text = node.value.replace(/[LlDdFf]$/, '');
      return { n: text };
    }
    case 'str':
      return node.value;
    case 'neg': {
      const v = value(node.operand);
      if (v?.n === undefined) throw new Skip('a negated non-number');
      return { n: v.n.startsWith('-') ? v.n.slice(1) : `-${v.n}` };
    }
    case 'ident':
      if (node.name === 'true') return true;
      if (node.name === 'false') return false;
      if (node.name === 'null' || node.name === 'ValNull') return null;
      if (node.name === 'Nil') return [];
      throw new Skip(`a variable of the test (${node.name})`);
    case 'member': {
      const n = name(node);
      if (n === 'List.empty' || n === 'Seq.empty') return [];
      if (n === 'Map.empty') return { ctx: [] };
      if (node.name === 'stripMargin') return str(node);
      throw new Skip(`a value of no known form (${n})`);
    }
    case 'call': {
      const callee = name(node.callee);
      if (callee === undefined) throw new Skip('a call of a call');
      if (LISTS.has(callee)) return node.args.map((a) => value(a.value));
      if (MAPS.has(callee)) {
        return {
          ctx: node.args.map((a) => {
            const pair = a.value;
            if (pair.kind !== 'pair') throw new Skip('a map that is not of pairs');
            return [str(pair.key), value(pair.value)];
          }),
        };
      }
      if (callee === 'ValRange') {
        const [start, end] = node.args.map((a) => a.value);
        const bound = (b) => {
          const kind = name(b.callee);
          if (kind !== 'ClosedRangeBoundary' && kind !== 'OpenRangeBoundary') {
            throw new Skip('a range bound of no known form');
          }
          return [kind === 'ClosedRangeBoundary', value(one(b))];
        };
        return { range: [...bound(start), ...bound(end)] };
      }
      if (callee === 'ValError') return { error: true };
      if (callee.endsWith('.stripMargin')) return str(node);
      const constructor = CONSTRUCTORS[callee];
      if (!constructor) throw new Skip(`a value of no known form (${callee})`);
      return constructor(one(node));
    }
    default:
      throw new Skip(`a value of no known form (${node.kind})`);
  }
}

// ======== the assertions ========

// `engine`: through FeelEngine, which hands the result to Java (a time loses its zone);
// otherwise the interpreter's own value.
const CALLS = {
  evaluateExpression: {
    kind: 'expression',
    engine: true,
    params: ['expression', 'variables', 'functions'],
  },
  eval: { kind: 'expression', engine: false, params: ['expression', 'variables', 'functions'] },
  evaluateUnaryTests: {
    kind: 'unaryTests',
    engine: true,
    params: ['expression', 'inputValue', 'variables', 'functions'],
  },
  evalUnaryTests: {
    kind: 'unaryTests',
    engine: false,
    params: ['inputValue', 'expression', 'variables'],
  },
};

/** The matcher after `should`: the expected outcome. */
function outcome(matcher) {
  const callee = matcher.kind === 'call' ? name(matcher.callee) : undefined;
  if (matcher.kind === 'binary' && matcher.op === 'and') {
    // returnNull() and reportFailure(…): only the result is ported
    const left = outcome(matcher.left);
    if (name(matcher.right.callee) !== 'reportFailure') throw new Skip('a combined matcher');
    return left;
  }
  switch (callee) {
    case 'returnResult':
    case 'be': {
      const expected = value(one(matcher));
      if (expected !== null && expected.error) return { fails: true };
      return { result: expected };
    }
    case 'returnNull':
      return { result: null };
    case 'failToParse':
      return { fails: 'parse' };
    case 'failWith': {
      const message = str(one(matcher));
      return { fails: message.includes('failed to parse') ? 'parse' : true };
    }
    default:
      throw new Skip(`the matcher ${callee ?? matcher.kind}`);
  }
}

function testName(lines, line) {
  for (let l = line - 1; l >= 0; l--) {
    const m = /(?:it|they|"[^"]*")\s+should\s+"((?:[^"\\]|\\.)*)"/.exec(lines[l] ?? '');
    if (m) {
      const subject = /^\s*"([^"]*)"\s+should/.exec(lines[l]);
      return subject ? `${subject[1]} should ${m[1]}` : `should ${m[1]}`;
    }
  }
  return '';
}

/** The token ranges of tests ScalaTest ignores: `ignore should "…" in { … }`. */
function ignoredRanges(tokens) {
  const ranges = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].value !== 'ignore' || tokens[i + 1]?.value !== 'should') continue;
    let j = i;
    while (j < tokens.length && tokens[j].value !== '{') j++;
    let depth = 0;
    const start = j;
    for (; j < tokens.length; j++) {
      if (tokens[j].value === '{') depth++;
      if (tokens[j].value === '}' && --depth === 0) break;
    }
    ranges.push([start, j]);
  }
  return ranges;
}

function portFile(file, root, cases, skipped) {
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const tokens = tokenize(text);
  const where = relative(root, file);
  const ignored = ignoredRanges(tokens);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (ignored.some(([from, to]) => i > from && i < to)) {
      if (CALLS[t.value] && tokens[i + 1]?.value === '(') {
        skipped.set('a test ScalaTest ignores', (skipped.get('a test ScalaTest ignores') ?? 0) + 1);
      }
      continue;
    }
    const call = CALLS[t.value];
    const before = tokens[i - 1];
    if (t.type !== 'ident' || !call || tokens[i + 1]?.value !== '(') continue;
    if (before && (before.value === '.' || before.value === 'def')) continue;
    const parser = new Parser(tokens, i + 1);
    try {
      const args = parser.args();
      if (!parser.is('ident', 'should')) continue; // not an assertion
      parser.next();
      if (parser.is('ident', 'not')) throw new Skip('a negated matcher');
      const expected = outcome(parser.expr());
      const named = {};
      args.forEach((arg, n) => {
        named[arg.name ?? call.params[n]] = arg.value;
      });
      if (named.functions || named.context) throw new Skip('functions or a context of the test');
      if (!named.expression) throw new Skip('no expression');
      const expression = str(named.expression);
      if (/\b(now|today)\s*\(/.test(expression)) throw new Skip('the clock');
      const variables = named.variables ? value(named.variables) : undefined;
      if (variables !== undefined && !variables.ctx) throw new Skip('variables of no known form');
      const testCase = {
        id: `${where}:${t.line}`,
        test: testName(lines, t.line),
        [call.kind]: expression,
      };
      if (call.engine) testCase.engine = true;
      if (call.kind === 'unaryTests') {
        if (!('inputValue' in named)) throw new Skip('no input value');
        testCase.input = value(named.inputValue);
      }
      if (variables) testCase.variables = variables.ctx;
      Object.assign(testCase, expected);
      cases.push(testCase);
    } catch (error) {
      if (!(error instanceof Skip)) throw error;
      skipped.set(error.message, (skipped.get(error.message) ?? 0) + 1);
    }
  }
}

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/port-feel-scala-tests.mjs <feel-scala checkout>');
  process.exit(2);
}
const testRoot = join(root, 'src/test/scala/org/camunda/feel');
const cases = [];
const skipped = new Map();
for (const dir of TEST_DIRS) {
  for (const file of readdirSync(join(testRoot, dir)).sort()) {
    const path = join(testRoot, dir, file);
    if (!file.endsWith('.scala') || SKIPPED_FILES.has(file) || !statSync(path).isFile()) continue;
    portFile(path, testRoot, cases, skipped);
  }
}
const out = {
  source: `https://github.com/camunda/feel-scala/tree/${FEEL_SCALA_VERSION}/src/test/scala/org/camunda/feel`,
  licence: 'Apache-2.0 (see LICENSE and NOTICE in this folder)',
  generatedBy: 'scripts/port-feel-scala-tests.mjs',
  cases,
};
const target = 'test/feel-scala/cases.json';
const options = { ...(await resolveConfig(target)), filepath: target };
writeFileSync(target, await format(JSON.stringify(out), options));
console.log(`${cases.length} cases ported`);
const total = [...skipped.values()].reduce((a, b) => a + b, 0);
console.log(`${total} assertions left out:`);
for (const [reason, count] of [...skipped].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(count).padStart(4)}  ${reason}`);
}
