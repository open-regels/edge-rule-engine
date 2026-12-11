// DMN models: parse once, evaluate decisions many times, with Operaton 2.1.5's results.
export { type JavaType, type TypedValue, TypeConversionError } from './java.ts';
export { fromJsonText } from './json.ts';
export {
  Decision,
  DecisionEvaluationError,
  type DecisionFailures,
  DecisionNotFoundError,
  DecisionResult,
  DMN_NAMESPACES,
  DmnModel,
  DmnModelError,
  parseDmn,
  type Variables,
} from './model.ts';
export { evaluateRest, RestError, type RestValue, type RestVariable } from './rest.ts';
export type {
  Aggregator,
  DecisionTable,
  HitPolicy,
  ResultEntry,
  TableInput,
  TableOutput,
  TableRule,
} from './table.ts';
export { parseXml, type XmlElement, XmlError } from './xml.ts';
