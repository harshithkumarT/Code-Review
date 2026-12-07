import { useCallback, useEffect, useState } from 'react';
import API, { getErrorMessage } from '../services/api';
import { useRealtimeEvent } from './useRealtime';
import { SOCKET_EVENTS } from '../services/socket';

/**
 * Teams the current user belongs to ([{ id, name, slug, role, memberCount, reviewCount }]).
 * Reloads when membership changes are pushed over the socket.
 */
export default function useTeams({ enabled = true } = {}) {
  const [teams, setTeams] = useState([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    setError('');
    try {
      const res = await API.get('/teams');
      setTeams(res.data.data.teams || []);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load teams.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) reload();
  }, [enabled, reload]);

  const onMembershipChange = () => {
    if (enabled) reload();
  };
  useRealtimeEvent(SOCKET_EVENTS.TEAM_ADDED, onMembershipChange);
  useRealtimeEvent(SOCKET_EVENTS.TEAM_REMOVED, onMembershipChange);
  useRealtimeEvent(SOCKET_EVENTS.TEAM_DELETED, onMembershipChange);

  return { teams, loading, error, reload, setTeams };
}
