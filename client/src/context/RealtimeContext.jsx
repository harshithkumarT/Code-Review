import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';
import { clearSession, refreshSession, SessionExpiredError } from '../services/api';
import { createSocket, SOCKET_EVENTS } from '../services/socket';
import { RealtimeContext } from '../hooks/useRealtime';

const toastsEnabled = () => {
  try {
    return localStorage.getItem('pref_toast_notif') !== 'false';
  } catch {
    return true;
  }
};

/**
 * Owns the single Socket.io connection for the signed-in user and fans server
 * events out to subscribers. Connects on sign-in, disconnects on sign-out, and
 * re-authenticates after an access-token refresh when the handshake was rejected.
 */
export const RealtimeProvider = ({ children }) => {
  const { user, accessToken } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const socketRef = useRef(null);
  const handlersRef = useRef(new Map()); // event -> Set<handler>
  const rejectedRef = useRef(false); // last handshake failed with 'unauthorized'
  const authFailuresRef = useRef(0); // consecutive rejected handshakes, to avoid refresh loops
  const pathRef = useRef(location.pathname);
  const [status, setStatus] = useState('disconnected'); // connecting | connected | disconnected

  useEffect(() => {
    pathRef.current = location.pathname;
  }, [location.pathname]);

  const dispatch = useCallback((event, payload) => {
    const handlers = handlersRef.current.get(event);
    if (!handlers) return;
    handlers.forEach((handler) => {
      try {
        handler(payload);
      } catch (err) {
        console.error(`Realtime handler for "${event}" failed:`, err);
      }
    });
  }, []);

  const subscribe = useCallback((event, handler) => {
    const map = handlersRef.current;
    if (!map.has(event)) map.set(event, new Set());
    map.get(event).add(handler);
    return () => {
      const set = map.get(event);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) map.delete(event);
    };
  }, []);

  const userId = user?.id ?? null;

  // One socket per signed-in user.
  useEffect(() => {
    if (!userId) return undefined;

    const socket = createSocket();
    socketRef.current = socket;
    rejectedRef.current = false;
    authFailuresRef.current = 0;
    setStatus('connecting');

    socket.on('connect', () => {
      rejectedRef.current = false;
      authFailuresRef.current = 0;
      setStatus('connected');
    });

    socket.on('disconnect', (reason) => {
      // 'io server disconnect' is not retried automatically by socket.io.
      setStatus(socket.active ? 'connecting' : 'disconnected');
      if (reason === 'io server disconnect') socket.connect();
    });

    socket.on('connect_error', (err) => {
      if (err?.message === 'unauthorized') {
        // Middleware rejections are not retried by socket.io. Refresh the token; the
        // accessToken effect below reconnects once a new token is in place.
        setStatus('disconnected');
        authFailuresRef.current += 1;
        if (authFailuresRef.current > 3) return; // give up until the next sign-in
        rejectedRef.current = true;
        refreshSession().catch((refreshErr) => {
          if (refreshErr instanceof SessionExpiredError) {
            clearSession({ reason: 'expired' }); // the refresh cookie is gone too: sign out everywhere
          } else {
            console.warn('Realtime re-authentication failed:', refreshErr?.message || refreshErr);
          }
        });
        return;
      }
      setStatus(socket.active ? 'connecting' : 'disconnected');
    });

    socket.onAny((event, payload) => dispatch(event, payload));
    socket.connect();

    return () => {
      socket.offAny();
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      setStatus('disconnected');
    };
  }, [userId, dispatch]);

  // After a token refresh, retry a handshake the server rejected.
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !accessToken) return;
    if (rejectedRef.current && !socket.connected && !socket.active) {
      rejectedRef.current = false;
      setStatus('connecting');
      socket.connect();
    }
  }, [accessToken]);

  // App-wide notifications.
  useEffect(() => {
    if (!userId) return undefined;

    const onReviewUpdated = (review) => {
      if (!review?.id || !toastsEnabled()) return;
      // The details page already shows the live state of this review.
      if (pathRef.current === `/reviews/${review.id}`) return;
      const open = { label: 'Open review', onClick: () => navigate(`/reviews/${review.id}`) };
      if (review.status === 'completed') {
        const score = review.score ?? '-';
        toast.reviewComplete(`Review '${review.title}' finished — score ${score}`, 8000, { action: open });
      } else if (review.status === 'failed') {
        toast.error(`Review '${review.title}' failed: ${review.errorMessage || 'Unknown error'}`, 10000, {
          action: open,
        });
      }
    };

    const onTeamAdded = () => {
      if (toastsEnabled()) {
        toast.info('You were added to a team.', 6000, { action: { label: 'View teams', onClick: () => navigate('/teams') } });
      }
    };

    const onTeamRemoved = () => {
      if (toastsEnabled()) toast.info('You were removed from a team.');
    };

    const unsubs = [
      subscribe(SOCKET_EVENTS.REVIEW_UPDATED, onReviewUpdated),
      subscribe(SOCKET_EVENTS.TEAM_ADDED, onTeamAdded),
      subscribe(SOCKET_EVENTS.TEAM_REMOVED, onTeamRemoved),
    ];
    return () => unsubs.forEach((unsub) => unsub());
  }, [userId, subscribe, toast, navigate]);

  const value = useMemo(() => ({ status, connected: status === 'connected', subscribe }), [status, subscribe]);

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
};
