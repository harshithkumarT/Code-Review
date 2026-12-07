import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';
import { KeyRound, AlertCircle, Loader2, CheckCircle2, Lock } from 'lucide-react';
import API, { applyFieldErrors, getErrorMessage } from '../services/api';
import AuthCard, { authButtonClass, authInputClass } from '../components/layout/AuthCard';
import { passwordRules, PASSWORD_HINT } from '../constants/auth';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({ defaultValues: { password: '', confirmPassword: '' } });
  const [done, setDone] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const password = watch('password');

  const tokenLooksValid = token.length >= 20 && token.length <= 200;

  const onSubmit = async (data) => {
    setErrorMsg('');
    try {
      await API.post('/auth/reset-password', { token, password: data.password });
      setDone(true);
    } catch (err) {
      const matched = applyFieldErrors(err, setError, ['password']);
      if (!matched) {
        setErrorMsg(
          err.response?.status === 400
            ? getErrorMessage(err, 'This reset link is invalid or has expired. Request a new one.')
            : getErrorMessage(err, 'Could not reset your password. Please try again.')
        );
      }
    }
  };

  if (!tokenLooksValid) {
    return (
      <AuthCard title="Invalid reset link" subtitle="This password reset link is missing or malformed." icon={KeyRound}>
        <Link to="/forgot-password" className={authButtonClass}>
          Request a new link
        </Link>
      </AuthCard>
    );
  }

  if (done) {
    return (
      <AuthCard title="Password updated" icon={CheckCircle2}>
        <div className="p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-300 text-xs" role="status">
          Your password has been changed and all existing sessions were signed out. Sign in with your new password.
        </div>
        <Link to="/login" replace className={authButtonClass}>
          Go to sign in
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Choose a new password" subtitle={PASSWORD_HINT} icon={Lock}>
      {errorMsg && (
        <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-400 text-xs flex items-start gap-2" role="alert">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {errorMsg}{' '}
            <Link to="/forgot-password" className="underline font-semibold">
              Request a new link
            </Link>
          </span>
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <div>
          <label htmlFor="password" className="block text-xs font-medium text-slate-300 mb-1">
            New Password
          </label>
          <input
            id="password"
            type="password"
            autoComplete="new-password"
            autoFocus
            {...register('password', passwordRules)}
            className={authInputClass}
            aria-invalid={!!errors.password}
          />
          {errors.password && <p className="text-[11px] text-rose-400 mt-1">{errors.password.message}</p>}
        </div>
        <div>
          <label htmlFor="confirmPassword" className="block text-xs font-medium text-slate-300 mb-1">
            Confirm New Password
          </label>
          <input
            id="confirmPassword"
            type="password"
            autoComplete="new-password"
            {...register('confirmPassword', {
              required: 'Please confirm your new password',
              validate: (v) => v === password || 'Passwords do not match',
            })}
            className={authInputClass}
            aria-invalid={!!errors.confirmPassword}
          />
          {errors.confirmPassword && <p className="text-[11px] text-rose-400 mt-1">{errors.confirmPassword.message}</p>}
        </div>
        <button type="submit" disabled={isSubmitting} className={authButtonClass}>
          {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
          Update password
        </button>
      </form>
    </AuthCard>
  );
}
