import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import API, { clearSession, refreshSession, setSession, subscribeAuth, SessionExpiredError } from '../services/api';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [accessToken, setAccessToken] = useState(null);
  const [loading, setLoading] = useState(true);
  // Why the last session ended ('expired' | 'logout' | 'logout_all' ...), for the login screen.
  const [sessionEndReason, setSessionEndReason] = useState(null);

  // The api module owns the token; mirror its events into React state. This also
  // picks up sessions/logouts that originate in other tabs.
  useEffect(() => {
    const unsubscribe = subscribeAuth((event) => {
      if (event.type === 'session') {
        setAccessToken(event.accessToken);
        if (event.user) setUser(event.user);
        setSessionEndReason(null);
      } else if (event.type === 'logout') {
        setAccessToken(null);
        setUser(null);
        setSessionEndReason(event.reason || 'logout');
      }
    });

    // Restore the session from the httpOnly refresh cookie (single-flight, so the
    // StrictMode double effect still issues one request).
    let active = true;
    refreshSession(null)
      .catch((err) => {
        if (!(err instanceof SessionExpiredError)) {
          console.warn('Session restore failed:', err?.message || err);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const login = useCallback(async (email, password) => {
    const res = await API.post('/auth/login', { email, password });
    setSession(res.data.data);
    return res.data;
  }, []);

  const register = useCallback(async (name, email, password) => {
    const res = await API.post('/auth/register', { name, email, password });
    setSession(res.data.data);
    return res.data;
  }, []);

  const logout = useCallback(async () => {
    try {
      await API.post('/auth/logout');
    } catch (err) {
      console.warn('Logout request failed:', err?.message || err);
    } finally {
      clearSession({ reason: 'logout' });
    }
  }, []);

  /** Revoke every refresh token for this account (all browsers/devices). */
  const logoutAll = useCallback(async () => {
    await API.post('/auth/logout-all');
    try {
      await API.post('/auth/logout'); // clear this browser's (now revoked) cookie
    } catch {
      /* cookie already invalid */
    }
    clearSession({ reason: 'logout_all' });
  }, []);

  /** Other sessions are revoked server-side; this one continues with the returned token. */
  const changePassword = useCallback(async (currentPassword, newPassword) => {
    const res = await API.put('/users/change-password', { currentPassword, newPassword });
    setSession(res.data.data);
    return res.data;
  }, []);

  /** Merge a fresh user object (e.g. after a profile or avatar update). */
  const updateUser = useCallback((nextUser) => {
    if (nextUser) setUser((prev) => ({ ...prev, ...nextUser }));
  }, []);

  const value = useMemo(
    () => ({ user, accessToken, loading, sessionEndReason, login, register, logout, logoutAll, changePassword, updateUser }),
    [user, accessToken, loading, sessionEndReason, login, register, logout, logoutAll, changePassword, updateUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
};
