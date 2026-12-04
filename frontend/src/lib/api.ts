export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, status: number, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const API_BASE =
  typeof window !== 'undefined'
    ? (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '')
    : (process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(
        /\/$/,
        '',
      );

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split('=').slice(1).join('=')) : null;
}

let csrfPromise: Promise<string> | null = null;

export async function ensureCsrfToken(): Promise<string> {
  const existing = readCookie('heosl_csrf');
  if (existing && existing.length >= 32) {
    return existing;
  }

  if (!csrfPromise) {
    csrfPromise = fetch(`${API_BASE}/api/auth/csrf`, {
      method: 'GET',
      credentials: 'include',
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to initialize CSRF token');
        const data = (await res.json()) as { csrfToken: string };
        return data.csrfToken;
      })
      .finally(() => {
        csrfPromise = null;
      });
  }

  return csrfPromise;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuthRefresh?: boolean } = {},
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers);

  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  if (MUTATING_METHODS.has(method) && !path.startsWith('/api/share/')) {
    const csrf = await ensureCsrfToken();
    headers.set('X-CSRF-Token', csrf);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    credentials: 'include',
  });

  if (
    response.status === 401 &&
    !options.skipAuthRefresh &&
    !path.startsWith('/api/auth/login') &&
    !path.startsWith('/api/auth/refresh')
  ) {
    // Attempt silent token rotation once
    const refreshCsrf = await ensureCsrfToken();
    const refreshRes = await fetch(`${API_BASE}/api/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-CSRF-Token': refreshCsrf },
    });

    if (refreshRes.ok) {
      return apiRequest<T>(path, { ...options, skipAuthRefresh: true });
    }
  }

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const errObj = typeof payload === 'object' && payload !== null ? (payload as { error?: { message?: string; code?: string; details?: unknown } }).error : undefined;
    throw new ApiError(
      errObj?.message || `Request failed with status ${response.status}`,
      response.status,
      errObj?.code || 'HTTP_ERROR',
      errObj?.details,
    );
  }

  return payload as T;
}

export function getApiBaseUrl(): string {
  return API_BASE;
}
