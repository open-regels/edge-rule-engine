/**
 * edge-rule-engine: an Operaton-compatible DMN 1.3 engine that evaluates decisions client side.
 *
 * Phase 2 of docs/plan.md: FEEL expressions, evaluated as feel-scala 1.21.1 (Operaton 2.1.5's FEEL
 * engine) evaluates them. The DMN layer follows in phase 3.
 */
export * from './feel/index.ts';

/** The Operaton release whose behaviour this engine reproduces. */
export const OPERATON_REFERENCE_VERSION = '2.1.5';
