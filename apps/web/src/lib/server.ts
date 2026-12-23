import { API_URL } from '../config.ts';

/** A refusal or failure in the server's own words. `status` is 0 when it could not be reached. */
export class ServerError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ServerError';
    this.status = status;
    this.code = code;
  }
}

/** Calls this app's own server. Exchanges are the business of `feed.ts`. */
export async function server<T = unknown>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ServerError(0, 'offline', 'The server could not be reached. Check your connection.');
  }
  const isJson = res.headers.get('content-type')?.includes('json');
  const data = isJson ? await res.json().catch(() => null) : null;
  if (res.ok && isJson) return data as T;
  // A static host answers every address with the app's own page.
  if (res.ok) throw new ServerError(0, 'no-server', 'There is no server here.');
  // Our own routes answer `{ error: { code, message } }`, the auth library `{ code, message }`.
  const problem = data?.error ?? data ?? {};
  throw new ServerError(
    res.status,
    String(problem.code ?? 'http'),
    String(problem.message ?? 'The server had a problem. Try again in a moment.'),
  );
}
