// JSON text as Operaton reads a Json variable: Jackson keeps a whole number exact (int, long or
// BigInteger) and reads any other number as a double, which enters FEEL through its text.
import { fromJs } from '../feel/convert.ts';
import { Dec } from '../feel/decimal.ts';
import type { Val } from '../feel/values.ts';

/** The third argument JSON.parse gives a reviver where the engine supports source text access. */
interface ReviverContext {
  source?: string;
}

const WHOLE = /^-?\d+$/;

export function fromJsonText(text: string): Val {
  const parsed: unknown = JSON.parse(
    text,
    function (_key, value: unknown, context?: ReviverContext) {
      if (typeof value !== 'number') return value;
      const source = context?.source;
      // Without source text access (older engines), a whole number beyond 2^53 is already rounded.
      if (source !== undefined && WHOLE.test(source)) return new Dec(source);
      return new Dec(String(value));
    }
  );
  return fromJs(parsed);
}
