/**
 * edge-rule-engine: an Operaton-compatible DMN 1.3 engine that evaluates decisions client side.
 *
 * Decisions with literal expressions (docs/plan.md, phase 3), and FEEL expressions on their own,
 * evaluated as Operaton 2.1.5 and its FEEL engine feel-scala 1.21.1 evaluate them.
 */
export * from './dmn/index.ts';
export * from './feel/index.ts';

/** The Operaton release whose behaviour this engine reproduces. */
export const OPERATON_REFERENCE_VERSION = '2.1.5';
