import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { GitPullRequest, Plug, Loader2, AlertCircle, Trash2, Copy, Check, KeyRound, ExternalLink, ShieldCheck, Webhook } from 'lucide-react';
import API, { applyFieldErrors, getErrorMessage } from '../services/api';
import { useToast } from '../context/ToastContext';
import useTeams from '../hooks/useTeams';
import { ui } from '../components/ui/styles';
import { formatDate } from '../utils/review';

const REPO_PATTERN = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

function CopyField({ label, value, secret = false }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(!secret);
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Clipboard access was denied. Select the value and copy it manually.');
    }
  };
  return (
    <div>
      <span className={ui.label}>{label}</span>
      <div className="flex items-stretch gap-2">
        <code className={`${ui.inset} flex-1 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100 break-all select-all`}>
          {revealed ? value : '•'.repeat(Math.min(value.length, 40))}
        </code>
        {secret && (
          <button type="button" onClick={() => setRevealed((v) => !v)} className={ui.secondaryButton}>
            {revealed ? 'Hide' : 'Show'}
          </button>
        )}
        <button type="button" onClick={onCopy} className={ui.secondaryButton} aria-label={`Copy ${label}`}>
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

function WebhookSetup({ result, onDone }) {
  const { repository, webhook } = result;
  const settingsUrl = `https://github.com/${repository.fullName}/settings/hooks/new`;
  return (
    <section className={`${ui.card} p-6 space-y-5 border-emerald-500/40`} aria-labelledby="webhook-setup-heading">
      <div className="space-y-1">
        <h2 id="webhook-setup-heading" className={ui.h2}>
          <Webhook className="w-4 h-4 text-emerald-500" /> Finish setup: add the webhook to {repository.fullName}
        </h2>
        <p className="text-xs text-amber-600 dark:text-amber-400 font-semibold">
          The webhook secret is shown only once. Copy it now; if you lose it, disconnect and reconnect the repository.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4">
        <CopyField label="Payload URL" value={webhook.url} />
        <CopyField label="Secret" value={webhook.secret} secret />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <CopyField label="Content type" value={webhook.contentType || 'application/json'} />
          <CopyField label="Events" value={(webhook.events || ['pull_request']).join(', ')} />
        </div>
      </div>

      <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
        <li>
          On GitHub, open the repository and go to <strong>Settings → Webhooks → Add webhook</strong>{' '}
          <a href={settingsUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-0.5">
            (open) <ExternalLink className="w-3 h-3" />
          </a>
          .
        </li>
        <li>
          Paste the <strong>Payload URL</strong> above.
        </li>
        <li>
          Set <strong>Content type</strong> to <code className="font-mono">application/json</code>.
        </li>
        <li>
          Paste the <strong>Secret</strong> above.
        </li>
        <li>
          Under <em>Which events would you like to trigger this webhook?</em> choose <strong>Let me select individual events</strong>,
          tick <strong>Pull requests</strong> only, keep <strong>Active</strong> checked, and click <strong>Add webhook</strong>.
        </li>
        <li>Open or update a pull request: an AI review is queued automatically and posted back as a PR comment.</li>
      </ol>

      <button type="button" onClick={onDone} className={ui.primaryButton}>
        <Check className="w-4 h-4" /> I've added the webhook
      </button>
    </section>
  );
}

export default function Integrations() {
  const toast = useToast();
  const { teams } = useTeams();
  const [repos, setRepos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [setup, setSetup] = useState(null); // { repository, webhook } shown once after connecting
  const [removingId, setRemovingId] = useState(null);

  const {
    register,
    handleSubmit,
    reset,
    setError: setFormError,
    formState: { errors, isSubmitting },
  } = useForm({ defaultValues: { fullName: '', accessToken: '', teamId: '' } });

  const loadRepos = async (signal) => {
    try {
      const res = await API.get('/integrations/github/repositories', { signal });
      setRepos(res.data.data.repositories || []);
      setError('');
    } catch (err) {
      if (!signal?.aborted) setError(getErrorMessage(err, 'Failed to load connected repositories.'));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    loadRepos(controller.signal);
    return () => controller.abort();
  }, []);

  const onConnect = async (data) => {
    try {
      const res = await API.post('/integrations/github/repositories', {
        fullName: data.fullName.trim(),
        accessToken: data.accessToken.trim(),
        ...(data.teamId ? { teamId: data.teamId } : {}),
      });
      setSetup(res.data.data);
      reset({ fullName: '', accessToken: '', teamId: '' }); // never keep the PAT in memory longer than needed
      loadRepos();
      toast.success(`${res.data.data.repository.fullName} connected.`);
    } catch (err) {
      reset({ ...data, accessToken: '' }, { keepErrors: true });
      if (!applyFieldErrors(err, setFormError, ['fullName', 'accessToken', 'teamId'])) {
        toast.error(getErrorMessage(err, 'Failed to connect the repository.'));
      }
    }
  };

  const onDisconnect = async (repo) => {
    if (!window.confirm(`Disconnect ${repo.fullName}? Pull requests will no longer be reviewed automatically. Remember to delete the webhook in GitHub too.`)) return;
    setRemovingId(repo.id);
    try {
      await API.delete(`/integrations/github/repositories/${repo.id}`);
      setRepos((prev) => prev.filter((r) => r.id !== repo.id));
      if (setup?.repository?.id === repo.id) setSetup(null);
      toast.success(`${repo.fullName} disconnected.`);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to disconnect the repository.'));
    } finally {
      setRemovingId(null);
    }
  };

  const teamName = (id) => teams.find((t) => t.id === id)?.name;

  return (
    <div className="space-y-6">
      <div>
        <h1 className={ui.h1}>
          <GitPullRequest className="w-6 h-6 text-indigo-500 dark:text-indigo-400" /> GitHub Integration
        </h1>
        <p className={`${ui.muted} mt-0.5`}>
          Connect a repository to get an automatic AI review on every pull request, posted back to GitHub as a comment.
        </p>
      </div>

      {setup && <WebhookSetup result={setup} onDone={() => setSetup(null)} />}

      <form onSubmit={handleSubmit(onConnect)} className={`${ui.card} p-6 space-y-4`} noValidate autoComplete="off">
        <h2 className={ui.h2}>
          <Plug className="w-4 h-4 text-indigo-500" /> Connect a repository
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="fullName" className={ui.label}>
              Repository <span className="text-rose-500">*</span>
            </label>
            <input
              id="fullName"
              {...register('fullName', {
                required: 'Repository is required',
                validate: (v) => REPO_PATTERN.test(v.trim()) || 'Use the form owner/repo',
              })}
              placeholder="owner/repo"
              className={`${ui.input} font-mono`}
              aria-invalid={!!errors.fullName}
            />
            {errors.fullName && <p className={ui.fieldError}>{errors.fullName.message}</p>}
          </div>
          <div>
            <label htmlFor="teamId" className={ui.label}>
              Share PR reviews with
            </label>
            <select id="teamId" {...register('teamId')} className={`${ui.input} cursor-pointer`}>
              <option value="">Only me</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name} (team board)
                </option>
              ))}
            </select>
            {errors.teamId && <p className={ui.fieldError}>{errors.teamId.message}</p>}
          </div>
        </div>
        <div>
          <label htmlFor="accessToken" className={ui.label}>
            Fine-grained personal access token <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <KeyRound className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
            <input
              id="accessToken"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              {...register('accessToken', {
                required: 'An access token is required',
                minLength: { value: 20, message: 'That does not look like a GitHub token' },
              })}
              placeholder="github_pat_..."
              className={`${ui.input} pl-10 font-mono`}
              aria-invalid={!!errors.accessToken}
            />
          </div>
          {errors.accessToken && <p className={ui.fieldError}>{errors.accessToken.message}</p>}
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 flex items-start gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-500" />
            <span>
              Create one at GitHub → Settings → Developer settings → Fine-grained tokens, limited to this repository, with{' '}
              <strong>Pull requests: Read and write</strong> and <strong>Contents: Read-only</strong>. It is encrypted at rest
              and never shown again.
            </span>
          </p>
        </div>
        <button type="submit" disabled={isSubmitting} className={ui.primaryButton}>
          {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />} Connect repository
        </button>
      </form>

      <section className={`${ui.card} p-6 space-y-4`}>
        <h2 className={ui.h2}>
          <GitPullRequest className="w-4 h-4" /> Connected repositories
        </h2>
        {loading ? (
          <div className="py-8 flex items-center justify-center text-indigo-500">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
        ) : error ? (
          <div className={ui.errorBox} role="alert">
            <AlertCircle className="w-4 h-4 shrink-0" /> {error}
          </div>
        ) : repos.length === 0 ? (
          <p className={ui.muted}>No repositories connected yet.</p>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {repos.map((repo) => (
              <li key={repo.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0">
                  <a
                    href={`https://github.com/${repo.fullName}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-semibold font-mono text-slate-800 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-300 inline-flex items-center gap-1"
                  >
                    {repo.fullName} <ExternalLink className="w-3 h-3" />
                  </a>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Connected {formatDate(repo.createdAt)}
                    {repo.teamId && <> · shared with {teamName(repo.teamId) || 'a team'}</>}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold self-start sm:self-auto ${
                    repo.active
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                      : 'bg-slate-500/10 text-slate-500 border-slate-500/30'
                  }`}
                >
                  {repo.active ? 'Active' : 'Inactive'}
                </span>
                <button type="button" onClick={() => onDisconnect(repo)} disabled={removingId === repo.id} className={`${ui.dangerButton} self-start sm:self-auto`}>
                  {removingId === repo.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Disconnect
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
