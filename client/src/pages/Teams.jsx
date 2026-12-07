import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { Users, Plus, Loader2, AlertCircle, ChevronRight, Code2 } from 'lucide-react';
import API, { applyFieldErrors, getErrorMessage } from '../services/api';
import { useToast } from '../context/ToastContext';
import useTeams from '../hooks/useTeams';
import { ui } from '../components/ui/styles';
import RoleBadge from '../components/team/RoleBadge';

export default function Teams() {
  const toast = useToast();
  const navigate = useNavigate();
  const { teams, loading, error, reload } = useTeams();
  const [creating, setCreating] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({ defaultValues: { name: '' } });

  const onCreate = async ({ name }) => {
    try {
      const res = await API.post('/teams', { name: name.trim() });
      const team = res.data.data.team;
      toast.success(`Team "${team.name}" created.`);
      reset();
      setCreating(false);
      navigate(`/teams/${team.id}`);
    } catch (err) {
      if (!applyFieldErrors(err, setError, ['name'])) toast.error(getErrorMessage(err, 'Failed to create team.'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className={ui.h1}>
            <Users className="w-6 h-6 text-indigo-500 dark:text-indigo-400" /> Team Workspaces
          </h1>
          <p className={`${ui.muted} mt-0.5`}>Share reviews on a common board, discuss findings and manage members.</p>
        </div>
        {!creating && (
          <button type="button" onClick={() => setCreating(true)} className={`${ui.primaryButton} self-start sm:self-auto`}>
            <Plus className="w-4 h-4" /> New Team
          </button>
        )}
      </div>

      {creating && (
        <form onSubmit={handleSubmit(onCreate)} className={`${ui.card} p-5 flex flex-col sm:flex-row gap-3 sm:items-start`} noValidate>
          <div className="flex-1">
            <label htmlFor="team-name" className={ui.label}>
              Team name
            </label>
            <input
              id="team-name"
              autoFocus
              {...register('name', {
                validate: (v) => v.trim().length >= 2 || 'Team name must be at least 2 characters',
                maxLength: { value: 120, message: 'Team name must be at most 120 characters' },
              })}
              className={ui.input}
              placeholder="e.g. Platform Backend"
              aria-invalid={!!errors.name}
            />
            {errors.name && <p className={ui.fieldError}>{errors.name.message}</p>}
          </div>
          <div className="flex gap-2 sm:pt-6">
            <button type="submit" disabled={isSubmitting} className={ui.primaryButton}>
              {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Create
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                reset();
              }}
              className={ui.secondaryButton}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-20 flex items-center justify-center text-indigo-500 dark:text-indigo-400">
          <Loader2 className="w-8 h-8 animate-spin" />
        </div>
      ) : error ? (
        <div className={ui.errorBox} role="alert">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={reload} className="underline font-semibold cursor-pointer">
            Retry
          </button>
        </div>
      ) : teams.length === 0 ? (
        <div className={`${ui.card} p-12 text-center space-y-3`}>
          <Users className="w-12 h-12 text-slate-400 dark:text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">No teams yet</h3>
          <p className={`${ui.muted} max-w-sm mx-auto`}>
            Create a team to share code reviews with colleagues, or ask a team admin to add you by email.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {teams.map((team) => (
            <Link key={team.id} to={`/teams/${team.id}`} className={`${ui.card} p-5 space-y-4 hover:border-indigo-500/40 group block`}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-cyan-500 text-white flex items-center justify-center font-bold shrink-0">
                    {team.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-300">
                      {team.name}
                    </h3>
                    <RoleBadge role={team.role} />
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1">
                  <Users className="w-3.5 h-3.5" /> {team.memberCount} member{team.memberCount === 1 ? '' : 's'}
                </span>
                <span className="flex items-center gap-1">
                  <Code2 className="w-3.5 h-3.5" /> {team.reviewCount} shared review{team.reviewCount === 1 ? '' : 's'}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
