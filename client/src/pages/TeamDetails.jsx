import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Users, UserPlus, Loader2, AlertCircle, Trash2, LogOut, LayoutGrid, Mail } from 'lucide-react';
import API, { applyFieldErrors, getErrorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useRealtimeEvent } from '../hooks/useRealtime';
import { SOCKET_EVENTS } from '../services/socket';
import ReviewBrowser from '../components/review/ReviewBrowser';
import RoleBadge from '../components/team/RoleBadge';
import { ui } from '../components/ui/styles';
import { formatDate } from '../utils/review';

const ROLE_RANK = { member: 1, admin: 2, owner: 3 };

export default function TeamDetails() {
  const { teamId } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [team, setTeam] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('board');
  const [busyMember, setBusyMember] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    setError: setFormError,
    formState: { errors, isSubmitting },
  } = useForm({ defaultValues: { email: '', role: 'member' } });

  const loadTeam = useCallback(
    async (signal) => {
      try {
        const res = await API.get(`/teams/${teamId}`, { signal });
        setTeam(res.data.data.team);
        setError('');
      } catch (err) {
        if (signal?.aborted) return;
        setError(getErrorMessage(err, 'Failed to load team.'));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [teamId]
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setTeam(null);
    loadTeam(controller.signal);
    return () => controller.abort();
  }, [loadTeam]);

  useRealtimeEvent(SOCKET_EVENTS.TEAM_MEMBERS_CHANGED, (event) => {
    if (event?.teamId === teamId) loadTeam();
  });
  useRealtimeEvent(SOCKET_EVENTS.TEAM_DELETED, (event) => {
    if (event?.teamId !== teamId) return;
    toast.info('This team was deleted.');
    navigate('/teams', { replace: true });
  });
  useRealtimeEvent(SOCKET_EVENTS.TEAM_REMOVED, (event) => {
    if (event?.teamId !== teamId) return;
    navigate('/teams', { replace: true });
  });

  const myRole = team?.role || 'member';
  const isOwner = myRole === 'owner';
  const isAdmin = ROLE_RANK[myRole] >= ROLE_RANK.admin;

  const canRemove = (member) => {
    if (member.id === user?.id) return false; // use "Leave team" instead
    if (isOwner) return true;
    return isAdmin && member.role === 'member';
  };

  const onAddMember = async ({ email, role }) => {
    try {
      await API.post(`/teams/${teamId}/members`, { email: email.trim(), role: isOwner ? role : 'member' });
      toast.success(`${email.trim()} added to the team.`);
      reset({ email: '', role: 'member' });
      loadTeam();
    } catch (err) {
      if (!applyFieldErrors(err, setFormError, ['email', 'role'])) {
        toast.error(getErrorMessage(err, 'Failed to add member.'));
      }
    }
  };

  const onChangeRole = async (member, role) => {
    if (role === member.role) return;
    if (role === 'owner' && !window.confirm(`Make ${member.name} an owner? Owners have full control of the team.`)) return;
    setBusyMember(member.id);
    try {
      await API.patch(`/teams/${teamId}/members/${member.id}`, { role });
      toast.success(`${member.name} is now ${role === 'admin' ? 'an admin' : `a ${role}`}.`);
      await loadTeam();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to change role.'));
    } finally {
      setBusyMember(null);
    }
  };

  const onRemove = async (member) => {
    if (!window.confirm(`Remove ${member.name} from ${team.name}?`)) return;
    setBusyMember(member.id);
    try {
      await API.delete(`/teams/${teamId}/members/${member.id}`);
      toast.success(`${member.name} was removed.`);
      await loadTeam();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to remove member.'));
    } finally {
      setBusyMember(null);
    }
  };

  const onLeave = async () => {
    if (!window.confirm(`Leave ${team.name}? You will lose access to its shared reviews.`)) return;
    setBusyMember(user.id);
    try {
      await API.delete(`/teams/${teamId}/members/${user.id}`);
      toast.success(`You left ${team.name}.`);
      navigate('/teams', { replace: true });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to leave the team.'));
      setBusyMember(null);
    }
  };

  const onDeleteTeam = async () => {
    if (!window.confirm(`Delete ${team.name}? Shared reviews stay with their authors but the board and membership are removed.`)) return;
    setDeleting(true);
    try {
      await API.delete(`/teams/${teamId}`);
      toast.success('Team deleted.');
      navigate('/teams', { replace: true });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete team.'));
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center text-indigo-500 dark:text-indigo-400">
        <Loader2 className="w-7 h-7 animate-spin" />
      </div>
    );
  }

  if (error || !team) {
    return (
      <div className={`${ui.card} p-8 text-center space-y-4 max-w-lg mx-auto my-12`}>
        <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Team unavailable</h2>
        <p className={ui.muted}>{error || 'This team does not exist or you are not a member.'}</p>
        <Link to="/teams" className={`${ui.secondaryButton} inline-flex`}>
          <ArrowLeft className="w-4 h-4" /> Back to teams
        </Link>
      </div>
    );
  }

  const tabClass = (key) =>
    `px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
      tab === key ? 'bg-indigo-600 text-white' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
    }`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-2">
          <Link to="/teams" className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 font-medium">
            <ArrowLeft className="w-3.5 h-3.5" /> All teams
          </Link>
          <h1 className={ui.h1}>
            <Users className="w-6 h-6 text-indigo-500 dark:text-indigo-400" /> {team.name}
            <RoleBadge role={myRole} />
          </h1>
          <p className={ui.muted}>
            {team.members?.length ?? 0} member{team.members?.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="flex bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 self-start sm:self-auto" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'board'} onClick={() => setTab('board')} className={tabClass('board')}>
            <LayoutGrid className="w-3.5 h-3.5" /> Review Board
          </button>
          <button type="button" role="tab" aria-selected={tab === 'members'} onClick={() => setTab('members')} className={tabClass('members')}>
            <Users className="w-3.5 h-3.5" /> Members
          </button>
        </div>
      </div>

      {tab === 'board' ? (
        <ReviewBrowser
          endpoint={`/teams/${teamId}/reviews`}
          realtimeEvent={SOCKET_EVENTS.TEAM_REVIEW_UPDATED}
          showAuthor
          emptyHint="No reviews are shared with this team yet. Choose this team under 'Share to Team' when submitting a review, or from a review's page."
        />
      ) : (
        <div className="space-y-6">
          {isAdmin && (
            <form onSubmit={handleSubmit(onAddMember)} className={`${ui.card} p-5 space-y-3`} noValidate>
              <h2 className={ui.h2}>
                <UserPlus className="w-4 h-4 text-indigo-500" /> Add a member
              </h2>
              <div className="flex flex-col sm:flex-row gap-3 sm:items-start">
                <div className="flex-1">
                  <div className="relative">
                    <Mail className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
                    <input
                      type="email"
                      {...register('email', {
                        required: 'Email is required',
                        pattern: { value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: 'Enter a valid email address' },
                      })}
                      placeholder="teammate@example.com"
                      aria-label="Member email"
                      aria-invalid={!!errors.email}
                      className={`${ui.input} pl-10`}
                    />
                  </div>
                  {errors.email && <p className={ui.fieldError}>{errors.email.message}</p>}
                </div>
                <select {...register('role')} aria-label="Role" className={`${ui.input} sm:w-36 cursor-pointer`} disabled={!isOwner}>
                  <option value="member">Member</option>
                  {isOwner && <option value="admin">Admin</option>}
                </select>
                <button type="submit" disabled={isSubmitting} className={ui.primaryButton}>
                  {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Add
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                The person needs an existing account. {isOwner ? 'Only owners can add admins.' : 'Admins can add members.'}
              </p>
            </form>
          )}

          <div className={`${ui.card} divide-y divide-slate-200 dark:divide-slate-800`}>
            {(team.members || []).map((member) => {
              const isMe = member.id === user?.id;
              return (
                <div key={member.id} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    {member.profileImage ? (
                      <img src={member.profileImage} alt="" className="w-9 h-9 rounded-full object-cover" />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-indigo-600/20 text-indigo-600 dark:text-indigo-300 flex items-center justify-center text-sm font-bold">
                        {(member.name || '?').charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {member.name} {isMe && <span className="text-xs font-normal text-slate-400">(you)</span>}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {member.email} · joined {formatDate(member.joinedAt)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {isOwner && !isMe ? (
                      <select
                        value={member.role}
                        onChange={(e) => onChangeRole(member, e.target.value)}
                        disabled={busyMember === member.id}
                        aria-label={`Role for ${member.name}`}
                        className={`${ui.inputSm} w-28 cursor-pointer`}
                      >
                        <option value="member">Member</option>
                        <option value="admin">Admin</option>
                        <option value="owner">Owner</option>
                      </select>
                    ) : (
                      <RoleBadge role={member.role} />
                    )}
                    {busyMember === member.id && <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />}
                    {canRemove(member) && (
                      <button
                        type="button"
                        onClick={() => onRemove(member)}
                        disabled={busyMember === member.id}
                        className="p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 rounded-lg cursor-pointer disabled:opacity-50"
                        aria-label={`Remove ${member.name}`}
                        title="Remove from team"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                    {isMe && (
                      <button type="button" onClick={onLeave} disabled={busyMember === member.id} className={ui.secondaryButton}>
                        <LogOut className="w-3.5 h-3.5" /> Leave
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {isOwner && (
            <div className={`${ui.card} p-5 border-rose-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
              <div>
                <h2 className="text-sm font-bold text-rose-600 dark:text-rose-400">Delete team</h2>
                <p className={ui.muted}>Removes the board and all memberships. Reviews remain with their authors.</p>
              </div>
              <button type="button" onClick={onDeleteTeam} disabled={deleting} className={ui.dangerButton}>
                {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />} Delete team
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
