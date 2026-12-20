import { ApiClientError } from './errors';

type FetchOptions = RequestInit & {
  params?: Record<string, string | number | boolean | undefined | null>;
};

export function createApiClient(baseUrl: string, getToken: () => Promise<string | null>) {
  const request = async <T>(endpoint: string, options: FetchOptions = {}): Promise<T> => {
    const { params, headers: customHeaders, ...restOptions } = options;
    const token = await getToken();

    // Setup base automated headers
    const headers = new Headers(customHeaders);
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    // Build the URL with optional search parameters
    const url = new URL(`${baseUrl}${endpoint}`);
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          url.searchParams.append(key, String(value));
        }
      });
    }

    const response = await fetch(url.toString(), {
      ...restOptions,
      headers,
    });

    if (!response.ok) {
      let payload: { message?: string; trackingId?: string } | undefined;
      let message: string | undefined;
      let trackingId: string | undefined;

      try {
        const text = await response.text();
        if (text) {
          const parsed: { message?: string; trackingId?: string } = JSON.parse(text);
          payload = parsed;
          message = parsed.message;
          trackingId = parsed.trackingId;
        }
      } catch {
        // If we can't parse JSON, we just pass the raw status info
      }

      throw new ApiClientError(
        response.status,
        response.statusText,
        message,
        trackingId,
        payload
      );
    }

    // Attempt to parse JSON strictly for 2xx codes
    if (response.status !== 204) {
      const text = await response.text();
      if (text) {
        return JSON.parse(text) as T;
      }
    }

    return {} as T;
  };

  return {
    get: <T>(endpoint: string, options?: Omit<FetchOptions, 'method' | 'body'>) => 
      request<T>(endpoint, { ...options, method: 'GET' }),
      
    post: <T>(endpoint: string, body?: unknown, options?: Omit<FetchOptions, 'method'>) => 
      request<T>(endpoint, { 
        ...options, 
        method: 'POST', 
        body: body ? JSON.stringify(body) : undefined 
      }),
      
    put: <T>(endpoint: string, body?: unknown, options?: Omit<FetchOptions, 'method'>) => 
      request<T>(endpoint, { 
        ...options, 
        method: 'PUT', 
        body: body ? JSON.stringify(body) : undefined 
      }),
      
    delete: <T>(endpoint: string, options?: Omit<FetchOptions, 'method' | 'body'>) => 
      request<T>(endpoint, { ...options, method: 'DELETE' }),
  };
}
