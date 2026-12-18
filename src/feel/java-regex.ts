// Java regular expressions (java.util.regex.Pattern), as feel-scala's string built-ins use them,
// translated to JavaScript ones. What translates exactly is translated; Java syntax JavaScript has
// no equivalent for (possessive quantifiers, atomic groups, class intersections, …) is refused
// with UnsupportedError rather than matched differently.
//
// Two differences remain. The flag `i` folds case for ASCII only in Java (without UNICODE_CASE),
// for all of Unicode in JavaScript.
// So does a back reference to a group that took no part in the match: it fails in Java and matches the
// empty string in JavaScript.
//
// java-regex.test.ts compares this with Java's own answers.
import { UnsupportedError } from './errors.ts';

/** The pattern is invalid: Java's PatternSyntaxException, or an illegal group reference. */
export class InvalidPatternError extends Error {
  override readonly name = 'InvalidPatternError';
}

/** The whitespace the x flag (Pattern.COMMENTS) skips. */
const COMMENT_WHITESPACE = ' \t\n\u000B\f\r';
const LINE_TERMINATOR = '\\n\\r\\u0085\\u2028\\u2029';
const END_OF_INPUT = '(?![\\s\\S])';

const AT_LINE_END = `(?=[${LINE_TERMINATOR}]|${END_OF_INPUT})`;
const AT_LAST_LINE_END = `(?=(?:\\r\\n|[${LINE_TERMINATOR}])?${END_OF_INPUT})`;
/** \r\n ends one line: nothing begins or ends between the two. */
const NOT_INSIDE_CRLF = '(?!(?<=\\r)\\n)';
/** `^` with the m flag: never at the end of the input, as in Perl. */
const AT_LINE_START = `(?:(?<![\\s\\S])|(?<=[${LINE_TERMINATOR}])${NOT_INSIDE_CRLF})(?=[\\s\\S])`;

/** Java's own content of \h, \s and \v: JavaScript's \s holds more, and its \v is one character. */
const HORIZONTAL = ' \\t\\xA0\\u1680\\u180e\\u2000-\\u200a\\u202f\\u205f\\u3000';
const SPACE = ' \\t\\n\\x0B\\f\\r';
const NOT_SPACE = '\\x00-\\x08\\x0E-\\x1F!-\\u{10FFFF}';
const VERTICAL = '\\n\\x0B\\f\\r\\u0085\\u2028\\u2029';

/** POSIX classes of java.util.regex (ASCII). */
const POSIX: Record<string, string> = {
  Lower: 'a-z',
  Upper: 'A-Z',
  ASCII: '\\x00-\\x7F',
  Alpha: 'a-zA-Z',
  Digit: '0-9',
  Alnum: 'a-zA-Z0-9',
  Punct: '!-\\/:-@\\[-`{-~',
  Graph: '!-~',
  Print: ' -~',
  Blank: ' \\t',
  Cntrl: '\\x00-\\x1F\\x7F',
  XDigit: '0-9a-fA-F',
  Space: SPACE,
};

const UNICODE_CATEGORY =
  /^(?:Is)?(L|Lu|Ll|Lt|Lm|Lo|M|Mn|Mc|Me|N|Nd|Nl|No|P|Pc|Pd|Ps|Pe|Pi|Pf|Po|S|Sm|Sc|Sk|So|Z|Zs|Zl|Zp|C|Cc|Cf|Co|Cn)$/;

const hex = (char: string) => `\\u{${(char.codePointAt(0) as number).toString(16)}}`;

function unsupported(pattern: string, what: string): never {
  throw new UnsupportedError(`The regular expression '${pattern}' uses ${what}: not supported`);
}

/** `\p{…}` or `\P{…}`: the JavaScript class content, without brackets. */
function property(pattern: string, name: string, negated: boolean): string {
  const posix = POSIX[name];
  if (posix !== undefined) {
    if (negated) return unsupported(pattern, `\\P{${name}}`);
    return posix;
  }
  const category = UNICODE_CATEGORY.exec(name)?.[1];
  if (category) return `\\${negated ? 'P' : 'p'}{${category}}`;
  const script = /^(?:Is|script=|sc=)(\w+)$/i.exec(name)?.[1];
  if (script && /^[A-Z][a-z]+$/.test(script)) return `\\${negated ? 'P' : 'p'}{Script=${script}}`;
  return unsupported(pattern, `the property \\p{${name}}`);
}

/**
 * Translates a Java pattern with feel-scala's flags (s, m, i, x) into a global, Unicode
 * JavaScript regular expression. Throws InvalidPatternError where Java would not compile it.
 */
export function compileJavaRegex(pattern: string, flags = ''): RegExp {
  const dotAll = flags.includes('s');
  const multiline = flags.includes('m');
  const comments = flags.includes('x');
  let out = '';
  let inClass = 0;
  // The capturing groups opened so far: how many digits a back reference takes depends on it.
  let groups = 0;
  let i = 0;
  let caseInsensitive = flags.includes('i');

  // A leading `(?i)`-style group of flags applies to the whole pattern.
  const leading = /^\(\?([imsx]+)\)/.exec(pattern);
  if (leading?.[1]) {
    const inline = leading[1];
    if (/[msx]/.test(inline)) unsupported(pattern, `the inline flags (?${inline})`);
    caseInsensitive ||= inline.includes('i');
    i = leading[0].length;
  }

  while (i < pattern.length) {
    const c = pattern[i] as string;
    if (comments && COMMENT_WHITESPACE.includes(c)) {
      i++;
      continue;
    }
    if (comments && c === '#' && inClass === 0) {
      while (i < pattern.length && pattern[i] !== '\n') i++;
      continue;
    }
    if (c === '\\') {
      const next = pattern[i + 1];
      if (next === undefined) throw new InvalidPatternError('Unexpected internal error');
      i += 2;
      if (/[0-9]/.test(next) && inClass === 0 && next !== '0') {
        // A back reference: \1, and \12 only when there are 12 groups by now.
        let digits = next;
        while (/[0-9]/.test(pattern[i] ?? '') && Number(digits + pattern[i]) <= groups) {
          digits += pattern[i++];
        }
        // A group, so that a digit that follows stays a digit of its own. A reference to a group that
        // is not there yet fails in Java, where JavaScript matches the empty string.
        out += Number(digits) > groups ? '(?!)' : `(?:\\${digits})`;
        continue;
      }
      switch (next) {
        case 'Q': {
          const end = pattern.indexOf('\\E', i);
          const quoted = end < 0 ? pattern.slice(i) : pattern.slice(i, end);
          out += [...quoted].map(hex).join('');
          i = end < 0 ? pattern.length : end + 2;
          continue;
        }
        case 'A':
          out += '(?<![\\s\\S])';
          continue;
        case 'z':
          out += END_OF_INPUT;
          continue;
        case 'Z':
          out += NOT_INSIDE_CRLF + AT_LAST_LINE_END;
          continue;
        case 'h':
          out += inClass > 0 ? HORIZONTAL : `[${HORIZONTAL}]`;
          continue;
        case 's':
          out += inClass > 0 ? SPACE : `[${SPACE}]`;
          continue;
        case 'v':
          out += inClass > 0 ? VERTICAL : `[${VERTICAL}]`;
          continue;
        case 'S':
          out += inClass > 0 ? NOT_SPACE : `[^${SPACE}]`;
          continue;
        case 'H':
        case 'V':
          if (inClass > 0) unsupported(pattern, `\\${next} in a character class`);
          out += `[^${next === 'H' ? HORIZONTAL : VERTICAL}]`;
          continue;
        case 'R':
          if (inClass > 0) throw new InvalidPatternError('\\R in a character class');
          out += `(?:\\r\\n|[${VERTICAL}])`;
          continue;
        case 'e':
          out += '\\u{1b}';
          continue;
        case 'a':
          out += '\\u{7}';
          continue;
        case '0': {
          const octal = /^[0-3]?[0-7]{1,2}/.exec(pattern.slice(i))?.[0];
          if (!octal) throw new InvalidPatternError('Illegal octal escape sequence');
          out += `\\u{${parseInt(octal, 8).toString(16)}}`;
          i += octal.length;
          continue;
        }
        case 'x':
          if (pattern[i] === '{') {
            const end = pattern.indexOf('}', i);
            if (end < 0) throw new InvalidPatternError('Unclosed hexadecimal escape sequence');
            out += `\\u{${pattern.slice(i + 1, end)}}`;
            i = end + 1;
          } else {
            out += '\\x';
          }
          continue;
        case 'p':
        case 'P': {
          let name: string;
          if (pattern[i] === '{') {
            const end = pattern.indexOf('}', i);
            if (end < 0) throw new InvalidPatternError('Unclosed character family');
            name = pattern.slice(i + 1, end);
            i = end + 1;
          } else {
            name = pattern[i] ?? '';
            if (name === '') throw new InvalidPatternError('Illegal character family');
            i++;
          }
          const content = property(pattern, name, next === 'P');
          out +=
            inClass > 0 || content.startsWith('\\p') || content.startsWith('\\P')
              ? content
              : `[${content}]`;
          continue;
        }
        case 'k':
          if (pattern[i] !== '<') {
            throw new InvalidPatternError("\\k is not followed by '<' for named capturing group");
          }
          out += '\\k';
          continue;
        case 'G':
        case 'X':
        case 'N':
          return unsupported(pattern, `\\${next}`);
        default:
          if (/[a-zA-Z]/.test(next)) {
            if (!/[dDwWbBtnrfcu]/.test(next)) {
              throw new InvalidPatternError(`Illegal/unsupported escape sequence \\${next}`);
            }
            out += `\\${next}`;
          } else {
            // Java lets any other character be escaped; JavaScript's Unicode mode does not.
            out += hex(next);
          }
          continue;
      }
    }
    if (inClass > 0) {
      if (c === '[') unsupported(pattern, 'a character class inside a character class');
      if (c === '&' && pattern[i + 1] === '&') unsupported(pattern, 'a class intersection (&&)');
      if (c === ']') inClass--;
      out += c;
      i++;
      continue;
    }
    switch (c) {
      case '[':
        inClass++;
        out += c;
        i++;
        if (pattern[i] === '^') {
          out += '^';
          i++;
        }
        // A ']' first in a class is a literal in Java.
        if (pattern[i] === ']') {
          out += '\\]';
          i++;
        }
        continue;
      case '.':
        out += dotAll ? '[\\s\\S]' : `[^${LINE_TERMINATOR}]`;
        i++;
        continue;
      case '^':
        out += multiline ? AT_LINE_START : c;
        i++;
        continue;
      case '$':
        out += NOT_INSIDE_CRLF + (multiline ? AT_LINE_END : AT_LAST_LINE_END);
        i++;
        continue;
      case '(':
        if (pattern[i + 1] === '?') {
          const rest = pattern.slice(i + 2);
          if (rest.startsWith('>')) unsupported(pattern, 'an atomic group (?>…)');
          if (/^[a-zA-Z-]+[):]/.test(rest)) unsupported(pattern, 'inline flags');
          if (/^<[a-zA-Z]/.test(rest)) groups++;
        } else {
          groups++;
        }
        out += c;
        i++;
        continue;
      case ']':
      case '}':
        // Literal in Java where they close nothing.
        out += `\\${c}`;
        i++;
        continue;
      case '*':
      case '+':
      case '?':
      case '{': {
        const quantifier = c === '{' ? (/^\{\d+(?:,\d*)?\}/.exec(pattern.slice(i))?.[0] ?? c) : c;
        out += quantifier;
        i += quantifier.length;
        if (pattern[i] === '+') unsupported(pattern, 'a possessive quantifier');
        continue;
      }
      default:
        out += c;
        i++;
    }
  }
  if (inClass > 0) throw new InvalidPatternError('Unclosed character class');
  try {
    return new RegExp(out, `gu${caseInsensitive ? 'i' : ''}`);
  } catch (error) {
    throw new InvalidPatternError((error as Error).message);
  }
}

/** The number of capturing groups of a regular expression. */
function groupCount(regex: RegExp): number {
  return (new RegExp(`${regex.source}|`, 'u').exec('') as RegExpExecArray).length - 1;
}

/** Matcher.replaceAll: `$n` and `${name}` refer to groups, `\` escapes the next character. */
export function javaReplace(input: string, regex: RegExp, replacement: string): string {
  const groups = groupCount(regex);
  let out = '';
  let last = 0;
  for (const match of input.matchAll(regex)) {
    out += input.slice(last, match.index);
    let i = 0;
    while (i < replacement.length) {
      const c = replacement[i] as string;
      if (c === '\\') {
        const next = replacement[i + 1];
        if (next === undefined) throw new InvalidPatternError('character to be escaped is missing');
        out += next;
        i += 2;
      } else if (c === '$') {
        const next = replacement[i + 1] ?? '';
        if (next === '{') {
          const end = replacement.indexOf('}', i);
          if (end < 0)
            throw new InvalidPatternError("named capturing group is missing trailing '}'");
          const name = replacement.slice(i + 2, end);
          const value = match.groups?.[name];
          if (!match.groups || !(name in match.groups)) {
            throw new InvalidPatternError(`No group with name {${name}}`);
          }
          out += value ?? '';
          i = end + 1;
        } else if (/[0-9]/.test(next)) {
          let group = Number(next);
          if (group > groups) throw new InvalidPatternError(`No group ${group}`);
          i += 2;
          while (/[0-9]/.test(replacement[i] ?? '')) {
            const longer = group * 10 + Number(replacement[i]);
            if (longer > groups) break;
            group = longer;
            i++;
          }
          out += match[group] ?? '';
        } else {
          throw new InvalidPatternError('Illegal group reference');
        }
      } else {
        out += c;
        i++;
      }
    }
    last = match.index + match[0].length;
  }
  return out + input.slice(last);
}

/** Pattern.split(input, -1): trailing empty strings stay; no empty first part for a zero-width match at 0. */
export function javaSplit(input: string, regex: RegExp): string[] {
  const parts: string[] = [];
  let index = 0;
  let found = false;
  for (const match of input.matchAll(regex)) {
    const start = match.index;
    const end = start + match[0].length;
    if (index === 0 && start === 0 && start === end) continue;
    found = true;
    parts.push(input.slice(index, start));
    index = end;
  }
  if (!found) return [input];
  parts.push(input.slice(index));
  return parts;
}
