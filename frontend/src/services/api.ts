
import { supabase } from './supabase';

export function getBaseApiUrl(): string {
  // Use the backend IP configured in .env
  if (process.env.EXPO_PUBLIC_API_URL) {
    return process.env.EXPO_PUBLIC_API_URL.replace(/\/$/, '');
  }

  return 'http://127.0.0.1:8000';
}

interface ApiOptions extends RequestInit {
  requireAuth?: boolean;
}

export async function apiRequest<T>(
  endpoint: string,
  options: ApiOptions = {}
): Promise<T> {
  const baseUrl = getBaseApiUrl();

  const {
    requireAuth = true,
    headers,
    ...requestOptions
  } = options;

  const requestHeaders = new Headers(headers);

  // Attach Supabase access token
  if (requireAuth) {
    const { data, error } = await supabase.auth.getSession();

    if (error) {
      throw new Error(error.message);
    }

    const token = data.session?.access_token;

    if (!token) {
      throw new Error('Session expired. Please log in again.');
    }

    requestHeaders.set('Authorization', `Bearer ${token}`);
  }

  // Detect FormData in React Native
  const isFormData =
    requestOptions.body instanceof FormData ||
    (requestOptions.body !== null &&
      typeof requestOptions.body === 'object' &&
      '_parts' in (requestOptions.body as any));

  if (isFormData) {
    // Let fetch set the multipart boundary automatically
    requestHeaders.delete('Content-Type');
  } else if (requestOptions.body !== undefined) {
    requestHeaders.set('Content-Type', 'application/json');
  }

  // Build request URL
  const requestUrl = `${baseUrl}${endpoint}`;

  console.log('API REQUEST:', {
    url: requestUrl,
    method: requestOptions.method || 'GET',
    isFormData,
  });

  let response: Response;

  try {
    response = await fetch(requestUrl, {
      ...requestOptions,
      headers: requestHeaders,
    });
  } catch (err: any) {
    console.error('API NETWORK ERROR:', err);

    throw new Error(
      `Cannot reach backend at ${baseUrl}. Make sure FastAPI is running on port 8000 and your phone and computer are connected to the same Wi-Fi network or phone hotspot.`
    );
  }

  console.log('API RESPONSE:', response.status, requestUrl);

  const responseData = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      responseData?.detail ||
      responseData?.message ||
      `Request failed with status ${response.status}`;

    console.error('API ERROR:', {
      status: response.status,
      url: requestUrl,
      message,
    });

    throw new Error(message);
  }

  return responseData as T;
}

// Convenience methods
export const api = {
  get: <T>(endpoint: string, requireAuth = true) =>
    apiRequest<T>(endpoint, {
      method: 'GET',
      requireAuth,
    }),

  post: <T>(endpoint: string, body: unknown, requireAuth = true) =>
    apiRequest<T>(endpoint, {
      method: 'POST',
      body: JSON.stringify(body),
      requireAuth,
    }),

  patch: <T>(endpoint: string, body: unknown, requireAuth = true) =>
    apiRequest<T>(endpoint, {
      method: 'PATCH',
      body: JSON.stringify(body),
      requireAuth,
    }),
};
