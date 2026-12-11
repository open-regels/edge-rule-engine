// The order in which Scala 2.13's immutable Map lists its keys. feel-scala keeps a context's
// entries in insertion order, but lists them through `getVariables`, which copies them into an
// immutable Map: up to four entries keep their order (Map1 to Map4), more go into a HashMap
// (CHAMP), which lists them in the order of their hashes. Reproduced from the recordings of
// `get entries` in test/fixtures/cases/feel-builtins.

/** java.lang.String.hashCode. */
export function javaStringHash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return h;
}

/** scala.collection.Hashing.improve. */
function improve(hcode: number): number {
  let h = (hcode + ~(hcode << 9)) | 0;
  h ^= h >>> 14;
  h = (h + (h << 4)) | 0;
  return h ^ (h >>> 10);
}

interface Keyed {
  key: string;
  hash: number;
}

/** A CHAMP trie's iteration: at each level, single entries by bit position, then sub-tries. */
function champ(items: Keyed[], shift: number): string[] {
  // Equal hashes all the way down share a collision node, in insertion order.
  if (shift >= 32) return items.map((item) => item.key);
  const byIndex = new Map<number, Keyed[]>();
  for (const item of items) {
    const index = (item.hash >>> shift) & 31;
    const bucket = byIndex.get(index);
    if (bucket) bucket.push(item);
    else byIndex.set(index, [item]);
  }
  const indexes = [...byIndex.keys()].sort((a, b) => a - b);
  const single = indexes.filter((i) => byIndex.get(i)?.length === 1);
  const nested = indexes.filter((i) => (byIndex.get(i)?.length ?? 0) > 1);
  return [
    ...single.map((i) => (byIndex.get(i) as Keyed[])[0]?.key as string),
    ...nested.flatMap((i) => champ(byIndex.get(i) as Keyed[], shift + 5)),
  ];
}

/** The keys in the order a Scala immutable Map built from them in this order lists them. */
export function scalaMapOrder(keys: readonly string[]): string[] {
  if (keys.length <= 4) return [...keys];
  return champ(
    keys.map((key) => ({ key, hash: improve(javaStringHash(key)) })),
    0
  );
}

/**
 * The keys in the order java.util.HashMap lists them, as Operaton's Spin plugin collects a JSON
 * object's fields into one before feel-scala sees them.
 */
export function javaHashMapOrder(keys: readonly string[]): string[] {
  let capacity = 16;
  while (keys.length > capacity * 0.75) capacity *= 2;
  const bucket = (key: string) => {
    const h = javaStringHash(key);
    return (h ^ (h >>> 16)) & (capacity - 1);
  };
  return keys
    .map((key, i) => ({ key, i, bucket: bucket(key) }))
    .sort((a, b) => a.bucket - b.bucket || a.i - b.i)
    .map(({ key }) => key);
}
