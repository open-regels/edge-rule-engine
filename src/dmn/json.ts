// JSON text as Operaton reads a Json variable: its Spin plugin parses it with Jackson, which keeps
// a whole number exact (int, long or BigInteger) and reads any other number as a double, and
// collects an object's fields into a java.util.HashMap, whose order feel-scala keeps for up to
// four entries.
import { fromJson } from '../feel/json.ts';
import { javaHashMapOrder } from '../feel/scala-map.ts';
import type { Val } from '../feel/values.ts';

export function fromJsonText(text: string): Val {
  const value = fromJson(text, javaHashMapOrder);
  if (value === undefined) throw new SyntaxError(`Not JSON: ${text.slice(0, 40)}`);
  return value;
}
