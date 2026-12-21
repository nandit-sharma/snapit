import { supabase } from './supabase';

export const API_BASE_URL = (
  (import.meta.env.VITE_API_URL as string | undefined) || 'http://127.0.0.1:8000'
).replace(/\/$/, '');

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(
  endpoint: string,
  options: RequestInit & { requireAuth?: boolean } = {}
): Promise<T> {
  const { requireAuth = true, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);

  if (requireAuth) {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw new ApiError(error.message, 401);
    const token = data.session?.access_token;
    if (!token) throw new ApiError('Your session has expired. Please sign in again.', 401);
    reqHeaders.set('Authorization', `Bearer ${token}`);
  }

  const isFormData = rest.body instanceof FormData;
  if (isFormData) {
    reqHeaders.delete('Content-Type');
  } else if (rest.body !== undefined && !reqHeaders.has('Content-Type')) {
    reqHeaders.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...rest,
      headers: reqHeaders,
    });
  } catch {
    throw new ApiError(
      `Cannot reach the SnapIT FastAPI backend at ${API_BASE_URL}. Confirm it is running on port 8000.`,
      0
    );
  }

  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const detail = body?.detail || body?.message || `Request failed (${res.status})`;
    throw new ApiError(detail, res.status);
  }

  return res.json() as Promise<T>;
}

export async function apiDownloadCsv(endpoint: string, fallbackName: string): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError('Session expired. Please sign in again.', 401);

  const res = await fetch(`${API_BASE_URL}${endpoint}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(body?.detail || `Export failed (${res.status})`, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
