// Recorded outcomes this engine does not reproduce, each with its reason and the answer it gives
// instead. The replay tests check that answer, so a difference that goes away is noticed too.
// README.md lists them for users.

export interface KnownDifference {
  /** Why the engine answers differently. */
  readonly reason: string;
  /** The value this engine gives, as the REST response body has it. */
  readonly ours: unknown;
}

const EXP_LOG =
  "Java's Math.exp and Math.log may differ from the correctly rounded result by one unit in the " +
  'last place; JavaScript engines give their own, also platform-dependent, answer.';

/** Keyed by fixture name and decision (or snippet) id. */
export const KNOWN_DIFFERENCES: ReadonlyMap<string, KnownDifference> = new Map([
  ['feel-builtins/all.json s046', { reason: EXP_LOG, ours: '2.718281828459045' }],
]);
