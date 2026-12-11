// A minimal reading of a DMN model whose decisions are all FEEL literal expressions, for the FEEL
// tests of phase 2. Test support only: the engine's own DMN layer arrives in phase 3
// (docs/plan.md) and replaces this.
import { parseExpression, type FeelExpression } from '../../src/feel/index.ts';

export interface LiteralDecision {
  id: string;
  /** The decision's variable: the name its result has, in the result and for other decisions. */
  variable: string;
  expression: FeelExpression;
  requiredDecisions: string[];
  requiredInputs: string[];
}

const unescapeXml = (text: string) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');

export function readLiteralModel(xml: string): Map<string, LiteralDecision> {
  const decisions = new Map<string, LiteralDecision>();
  for (const [element] of xml.matchAll(/<decision\b[\s\S]*?<\/decision>/g)) {
    const id = /<decision\b[^>]*\sid="([^"]+)"/.exec(element)?.[1];
    const variable = /<variable\b[^>]*\sname="([^"]+)"/.exec(element)?.[1];
    const text = /<literalExpression\b[\s\S]*?<text>([\s\S]*?)<\/text>/.exec(element)?.[1];
    if (!id || !variable || text === undefined) {
      throw new Error(`Not a FEEL literal expression decision: ${element.slice(0, 80)}`);
    }
    decisions.set(id, {
      id,
      variable,
      expression: parseExpression(unescapeXml(text)),
      requiredDecisions: [...element.matchAll(/<requiredDecision href="#([^"]+)"/g)].map(
        (m) => m[1] as string
      ),
      requiredInputs: [...element.matchAll(/<requiredInput href="#([^"]+)"/g)].map(
        (m) => m[1] as string
      ),
    });
  }
  return decisions;
}

/** The input data elements: id to variable name. */
export function readInputData(xml: string): Map<string, string> {
  const inputs = new Map<string, string>();
  for (const [element] of xml.matchAll(/<inputData\b[\s\S]*?<\/inputData>/g)) {
    const id = /<inputData\b[^>]*\sid="([^"]+)"/.exec(element)?.[1];
    const name = /<variable\b[^>]*\sname="([^"]+)"/.exec(element)?.[1];
    if (id && name) inputs.set(id, name);
  }
  return inputs;
}
