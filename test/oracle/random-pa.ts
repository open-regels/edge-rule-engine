// Random inputs for pa_prognose_2026, for differential testing (differential.ts): the shapes of
// the recorded PA cases, with their values drawn at random, and now and then a value or a whole
// field missing, null or out of the ordinary. The same seed gives the same inputs.
import type { FixtureVariable } from './fixture.ts';

/** mulberry32: a small, seeded generator of numbers in [0, 1). */
export function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BRON_TYPES = ['AOW', 'PENSIOEN', 'LOON', 'LIJFRENTE', 'WINST', 'UITKERING', null];

/** The variables of one random case. */
export function randomPaInput(random: () => number): Record<string, FixtureVariable> {
  const chance = (p: number) => random() < p;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  /** An amount in euros: whole or with cents, now and then zero. */
  const amount = (max: number) => {
    if (chance(0.08)) return 0;
    const euros = random() * max;
    return chance(0.5) ? Math.round(euros) : Math.round(euros * 100) / 100;
  };
  const date = (year: number, month = int(1, 12), day = int(1, 28)) =>
    `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  /** A value, or (rarely) null, or (rarely) left out: undefined drops the field. */
  const maybe = <T>(value: T, nullable = 0.05, missing = 0.02): T | null | undefined =>
    chance(missing) ? undefined : chance(nullable) ? null : value;
  const object = (entries: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(entries).filter(([, v]) => v !== undefined));

  const year = chance(0.85) ? 2026 : pick([2025, 2027]);
  const peildatum = chance(0.8) ? `${year}-08-31` : date(year);

  const birthYear = int(1940, 1975);
  const persoon = object({
    geboortedatum: maybe(date(birthYear)),
    aowIngangsdatum: maybe(date(birthYear + pick([65, 66, 67]), int(1, 12), pick([1, 12, 28]))),
    fiscaleWoonplaats: maybe(chance(0.88) ? 'NL' : pick(['BE', 'DE', 'ES'])),
    fiscalePartner: maybe(chance(0.5)),
    aowNormAlleenstaande: maybe(chance(0.5), 0.1),
  });

  const bronIds: string[] = [];
  const bronnen = Array.from({ length: pick([0, 1, 1, 2, 2, 2, 3, 3, 4, 6]) }, () => {
    const bronId = `b-${Math.floor(random() * 36 ** 4)
      .toString(36)
      .padStart(4, '0')}`;
    bronIds.push(bronId);
    const type = pick(BRON_TYPES);
    const starts = chance(0.6) ? null : date(year, int(1, 8), 1);
    const ends = chance(0.8)
      ? null
      : date(year, int(starts ? Number(starts.slice(5, 7)) : 1, 12), 28);
    const bruto = amount(type === 'AOW' ? 20000 : pick([15000, 60000, 150000]));
    const expected = chance(0.1) ? null : amount(bruto * 0.6 + 1);
    const lhRate = pick([0, 0.08, 0.2, 0.37, 0.5]);
    return object({
      bronId,
      inhoudingsplichtigeId: `P${int(1, 5)}`,
      type: maybe(type, 0.03),
      herkomst: chance(0.85) ? 'BRON' : 'BURGER',
      peildatum: maybe(peildatum, 0.02),
      ingangsdatum: starts,
      einddatum: ends,
      lhkStatus: maybe(pick(['JA', 'NEE', 'ONBEKEND'])),
      brutoGerealiseerd: maybe(bruto),
      brutoVerwacht: expected,
      bijzondereUitkeringen: maybe(amount(3000), 0.03),
      ingehoudenLh: maybe(Math.round(bruto * lhRate * 100) / 100, 0.1),
      ingehoudenZvw: maybe(Math.round(bruto * 0.0526 * 100) / 100),
      verwachtLh: expected === null ? null : maybe(Math.round(expected * lhRate * 100) / 100, 0.1),
      verwachtZvw: expected === null ? null : maybe(Math.round(expected * 0.0526 * 100) / 100),
    });
  });

  const aanslag = object({
    box2: maybe(chance(0.8) ? 0 : amount(20000), 0.1),
    box3: maybe(chance(0.6) ? 0 : amount(5000), 0.1),
    aftrekposten: maybe(chance(0.6) ? 0 : amount(10000), 0.1),
    voorlopigeAanslag: maybe(chance(0.5) ? 0 : amount(8000), 0.1),
  });

  const context = object({
    belastingjaar: maybe(year, 0.03),
    peildatum: maybe(peildatum, 0.03),
    compleetBevestigd: chance(0.6),
    scenarioBInstantie: bronIds.length > 0 && chance(0.25) ? pick(bronIds) : null,
  });

  const variables: Record<string, FixtureVariable> = {};
  const add = (name: string, value: unknown) => {
    // Now and then a whole input is missing.
    if (!chance(0.02)) variables[name] = { type: 'Json', value };
  };
  add('persoon', persoon);
  add('bronnen', bronnen);
  add('aanslag', aanslag);
  add('context', context);
  return variables;
}
