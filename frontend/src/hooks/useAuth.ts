
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getMe,
  ApiRequestError,
  type MeResponse,
} from '../services/api';

interface UseAuthResult {
  me: MeResponse | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<MeResponse | null>;
  logout: () => void;
}

export function useAuth(): UseAuthResult {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Tracks the latest authentication request.
  // Prevents older requests from overwriting newer authentication state.
  const requestId = useRef(0);

  const load = useCallback(async (): Promise<MeResponse | null> => {
    const currentRequest = ++requestId.current;
    const token = localStorage.getItem('servicefinder_access_token');

    // No access token means there is no authenticated session to restore.
    if (!token) {
      setMe(null);
      setLoading(false);
      setError(null);
      return null;
    }

    setLoading(true);
    setError(null);

    try {
      const result = await getMe();

      // Ignore the response if another authentication request has started.
      if (currentRequest !== requestId.current) {
        return null;
      }

      setMe(result);
      return result;
    } catch (err) {
      // Ignore errors from outdated requests as well.
      if (currentRequest !== requestId.current) {
        return null;
      }

      setMe(null);

      // Only remove stored credentials when the server rejects the token.
      if (err instanceof ApiRequestError && err.status === 401) {
        localStorage.removeItem('servicefinder_access_token');
        localStorage.removeItem('servicefinder_refresh_token');
      }

      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load profile'
      );

      return null;
    } finally {
      // Only the latest request should control the loading state.
      if (currentRequest === requestId.current) {
        setLoading(false);
      }
    }
  }, []);

  // Restore the authenticated user when the provider first mounts.
  useEffect(() => {
    void load();
  }, [load]);

  const logout = useCallback(() => {
    // Invalidate any pending profile request.
    requestId.current++;

    localStorage.removeItem('servicefinder_access_token');
    localStorage.removeItem('servicefinder_refresh_token');

    setMe(null);
    setLoading(false);
    setError(null);
  }, []);

  return {
    me,
    loading,
    error,
    refresh: load,
    logout,
  };
}
