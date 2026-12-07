import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { KeyRound, Mail, AlertCircle, Loader2, CheckCircle2, ArrowLeft } from 'lucide-react';
import API, { applyFieldErrors, getErrorMessage } from '../services/api';
import AuthCard, { authButtonClass, authInputClass } from '../components/layout/AuthCard';

export default function ForgotPassword() {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({ defaultValues: { email: '' } });
  const [sentTo, setSentTo] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const onSubmit = async ({ email }) => {
    setErrorMsg('');
    try {
      await API.post('/auth/forgot-password', { email: email.trim() });
      setSentTo(email.trim());
    } catch (err) {
      if (!applyFieldErrors(err, setError, ['email'])) {
        setErrorMsg(getErrorMessage(err, 'Could not send the reset email. Please try again.'));
      }
    }
  };

  return (
    <AuthCard title="Reset your password" subtitle="We'll email you a link to choose a new password." icon={KeyRound}>
      {sentTo ? (
        <div className="space-y-4">
          <div className="p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-300 text-xs flex gap-2" role="status">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              If an account exists for <strong>{sentTo}</strong>, a password reset link is on its way. The link expires
              soon and can be used once. Check your spam folder if it doesn't arrive within a few minutes.
            </span>
          </div>
          <button type="button" onClick={() => setSentTo('')} className="w-full text-xs text-slate-400 hover:text-slate-200 cursor-pointer">
            Use a different email
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {errorMsg && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-400 text-xs flex items-center gap-2" role="alert">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
          <div>
            <label htmlFor="email" className="block text-xs font-medium text-slate-300 mb-1">
              Email Address
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              autoFocus
              {...register('email', {
                required: 'Email is required',
                pattern: { value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: 'Enter a valid email address' },
              })}
              className={authInputClass}
              placeholder="developer@example.com"
              aria-invalid={!!errors.email}
            />
            {errors.email && <p className="text-[11px] text-rose-400 mt-1">{errors.email.message}</p>}
          </div>
          <button type="submit" disabled={isSubmitting} className={authButtonClass}>
            {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
            Send reset link
          </button>
        </form>
      )}

      <p className="text-center text-xs text-slate-400">
        <Link to="/login" className="text-indigo-400 hover:underline font-medium inline-flex items-center gap-1">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
        </Link>
      </p>
    </AuthCard>
  );
}
