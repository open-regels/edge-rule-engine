// A FEEL range, feel-scala's ValRange: `[1..10]`, `(1..10]`, `]1..10[`. In feel-scala 1.21.1 a
// range is a value only as an argument of a function (`before(1, [2..5])`); elsewhere an interval
// is a unary test on the input value (`x in [1..10]`).
import type { Val } from './values.ts';

export interface RangeBoundary {
  readonly value: Val;
  readonly closed: boolean;
}

export class FeelRange {
  readonly start: RangeBoundary;
  readonly end: RangeBoundary;

  constructor(start: RangeBoundary, end: RangeBoundary) {
    this.start = start;
    this.end = end;
  }

  /** ValRange.toString: `[1..10]`, `(1..10)`, with each value as feel-scala prints it. */
  toString(show: (value: Val) => string): string {
    return `${this.start.closed ? '[' : '('}${show(this.start.value)}..${show(this.end.value)}${this.end.closed ? ']' : ')'}`;
  }
}
