import { createContext, useContext, useEffect, useRef } from 'react';

/** Provided by RealtimeProvider (context/RealtimeContext.jsx). */
export const RealtimeContext = createContext(null);

/** { status: 'connecting'|'connected'|'disconnected', connected, subscribe(event, handler) => unsubscribe } */
export const useRealtime = () => {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error('useRealtime must be used within a RealtimeProvider');
  return ctx;
};

/**
 * Subscribe to one realtime event for the lifetime of the calling component.
 * The latest handler is always used without resubscribing on every render.
 */
export const useRealtimeEvent = (event, handler) => {
  const { subscribe } = useRealtime();
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });
  useEffect(() => subscribe(event, (payload) => handlerRef.current?.(payload)), [event, subscribe]);
};
