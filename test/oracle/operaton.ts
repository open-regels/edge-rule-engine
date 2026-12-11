// A minimal client for the reference engine's REST API: its version, a deployment, and the
// evaluation of a decision by key. Every request has a timeout, and a redirect is an error, so
// the credentials never follow one to another host.
import type { EngineConfig } from './config.ts';
import { type Outcome, parseExactJson, type VariableType } from './fixture.ts';

const TIMEOUT_MS = 30_000;

function headers(config: EngineConfig, extra: Record<string, string> = {}) {
  const token = Buffer.from(`${config.user}:${config.password}`).toString('base64');
  return { Authorization: `Basic ${token}`, Accept: 'application/json', ...extra };
}

async function request(config: EngineConfig, path: string, init: RequestInit = {}) {
  try {
    return await fetch(`${config.baseUrl}${path}`, {
      ...init,
      headers: { ...headers(config), ...(init.headers as Record<string, string>) },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(
      `No answer from ${config.baseUrl} (${(error as Error).message}). Is Operaton running? ` +
        'Start it with `docker compose up -d` (compose.yaml).',
      { cause: error }
    );
  }
}

/** The engine's error type and message, when it gave them as JSON. */
async function errorBody(response: Response) {
  try {
    const body = (await response.json()) as { type?: unknown; message?: unknown };
    return {
      type: typeof body.type === 'string' ? body.type : null,
      message: typeof body.message === 'string' ? body.message : null,
    };
  } catch {
    return { type: null, message: null };
  }
}

/** The engine's version, e.g. `2.1.5`. */
export async function engineVersion(config: EngineConfig): Promise<string> {
  const response = await request(config, '/version');
  if (!response.ok) throw new Error(`Reading the engine version failed (${response.status})`);
  const { version } = (await response.json()) as { version?: unknown };
  if (typeof version !== 'string') throw new Error('The engine did not state its version');
  return version;
}

/**
 * Deploys one model file as deployment `name`. With deploy-changed-only, a model that did not
 * change gives no new version.
 */
export async function deploy(
  config: EngineConfig,
  name: string,
  file: { name: string; xml: string }
): Promise<void> {
  const form = new FormData();
  form.set('deployment-name', name);
  form.set('deploy-changed-only', 'true');
  form.set(`data-${file.name}`, new Blob([file.xml], { type: 'text/xml' }), file.name);
  const response = await request(config, '/deployment/create', { method: 'POST', body: form });
  if (!response.ok) {
    const { type, message } = await errorBody(response);
    throw new Error(
      `Deploying ${file.name} failed (${response.status} ${[type, message].filter(Boolean).join(': ')})`
    );
  }
}

/**
 * Evaluates the newest version of decision `key`. A failure of the evaluation is an outcome to
 * record, not an error: Operaton's answer is what the engine under test must reproduce.
 */
export async function evaluate(
  config: EngineConfig,
  key: string,
  variables: Record<string, { type: VariableType; value: unknown }>
): Promise<Outcome> {
  const response = await request(
    config,
    `/decision-definition/key/${encodeURIComponent(key)}/evaluate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variables }),
    }
  );
  if (response.status === 404) {
    throw new Error(`The engine has no decision ${key}: was its model deployed?`);
  }
  if (!response.ok) return { error: { status: response.status, ...(await errorBody(response)) } };
  return {
    result: parseExactJson(await response.text()) as Extract<
      Outcome,
      { result: unknown }
    >['result'],
  };
}
