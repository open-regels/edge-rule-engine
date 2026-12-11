// Where the reference engine is, and the guard that keeps the recorder on this machine.
//
// The recorder deploys models and sends their inputs, so it talks only to an engine on
// localhost: never a shared or public one, and the credentials never leave the machine.

export interface EngineConfig {
  baseUrl: string;
  user: string;
  password: string;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The default: the engine of compose.yaml. */
export const DEFAULT_BASE_URL = 'http://localhost:8089/engine-rest';

/** The configuration from the environment, refused for any engine but a local one. */
export function engineConfig(env: Record<string, string | undefined> = process.env): EngineConfig {
  const baseUrl = (env['OPERATON_BASE_URL'] ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const { hostname } = new URL(baseUrl);
  if (!LOCAL_HOSTS.has(hostname)) {
    throw new Error(`The recorder only talks to an engine on localhost, not ${hostname}.`);
  }
  return {
    baseUrl,
    user: env['OPERATON_USER'] ?? 'demo',
    password: env['OPERATON_PASSWORD'] ?? 'demo',
  };
}
