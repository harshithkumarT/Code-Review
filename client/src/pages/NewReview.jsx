import { useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { useNavigate, Link } from 'react-router-dom';
import API, { applyFieldErrors, getErrorMessage, newIdempotencyKey } from '../services/api';
import FileUploadZone from '../components/FileUploadZone';
import LazyCodeEditor from '../components/LazyCodeEditor';
import { useToast } from '../context/ToastContext';
import useTeams from '../hooks/useTeams';
import { LANGUAGES, MAX_CODE_CHARS, preferredLanguage } from '../constants/languages';
import { ui } from '../components/ui/styles';
import { Code2, FileCode, Sparkles, Send, ShieldAlert, Zap, Layers, AlertCircle, RefreshCw, Activity, Users } from 'lucide-react';

const SERVER_FIELDS = ['title', 'language', 'codeSnippet', 'teamId'];

const OPTIONS = [
  { name: 'checkSecurity', label: 'Security Vulnerabilities', icon: ShieldAlert, color: 'text-rose-500 dark:text-rose-400' },
  { name: 'checkPerformance', label: 'Performance Optimizations', icon: Zap, color: 'text-amber-500 dark:text-amber-400' },
  { name: 'checkCleanCode', label: 'SOLID Clean Code Rules', icon: Layers, color: 'text-cyan-500 dark:text-cyan-400' },
  { name: 'calculateComplexity', label: 'Complexity Analysis', icon: Activity, color: 'text-emerald-500 dark:text-emerald-400' },
];

export default function NewReview() {
  const toast = useToast();
  const navigate = useNavigate();
  const { teams } = useTeams();

  const {
    register,
    control,
    handleSubmit,
    setValue,
    getValues,
    watch,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm({
    defaultValues: {
      title: '',
      language: preferredLanguage(),
      codeSnippet: '',
      teamId: '',
      checkSecurity: true,
      checkPerformance: true,
      checkCleanCode: true,
      calculateComplexity: true,
    },
  });

  const [inputMethod, setInputMethod] = useState('paste'); // 'paste' | 'upload'
  const [uploadedFile, setUploadedFile] = useState(null);
  const [uploadPreview, setUploadPreview] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState('');

  const selectedLanguage = watch('language');
  const codeSnippet = watch('codeSnippet');

  const handleFileLoaded = (content, fileName, file) => {
    setUploadedFile(file || null);
    setUploadPreview(content || '');
    if (file && fileName && !getValues('title')) {
      setValue('title', `Review: ${fileName}`, { shouldValidate: true });
    }
    if (file) toast.success(`File ${fileName} ready for review.`);
  };

  const handleLanguageDetected = (detected) => {
    if (LANGUAGES.includes(detected)) setValue('language', detected, { shouldValidate: true });
  };

  const handleServerError = (err) => {
    const matched = applyFieldErrors(err, setError, SERVER_FIELDS);
    const message = getErrorMessage(err, 'Failed to submit code for review.');
    setSubmissionError(matched ? 'Please fix the highlighted fields.' : message);
    toast.error(message);
  };

  const submitSnippet = (data) =>
    API.post(
      '/reviews',
      {
        title: data.title.trim(),
        language: data.language,
        codeSnippet: data.codeSnippet,
        checkSecurity: data.checkSecurity,
        checkPerformance: data.checkPerformance,
        checkCleanCode: data.checkCleanCode,
        calculateComplexity: data.calculateComplexity,
        ...(data.teamId ? { teamId: data.teamId } : {}),
      },
      { headers: { 'Idempotency-Key': newIdempotencyKey() } }
    );

  const submitUpload = (data) => {
    const form = new FormData();
    form.append('codeFile', uploadedFile);
    if (data.title.trim()) form.append('title', data.title.trim());
    form.append('language', data.language);
    if (data.teamId) form.append('teamId', data.teamId);
    OPTIONS.forEach(({ name }) => form.append(name, String(Boolean(data[name]))));
    return API.post('/reviews/upload-file', form, { headers: { 'Idempotency-Key': newIdempotencyKey() } });
  };

  const onSubmit = async (data) => {
    if (submitting) return;
    setSubmissionError('');

    if (inputMethod === 'upload' && !uploadedFile) {
      const msg = 'Choose a source file to upload.';
      setSubmissionError(msg);
      toast.error(msg);
      return;
    }

    setSubmitting(true);
    try {
      const res = inputMethod === 'upload' ? await submitUpload(data) : await submitSnippet(data);
      const review = res.data.data.review;
      toast.info(`'${review.title}' queued for AI review. You'll be notified when it's done.`);
      navigate(`/reviews/${review.id}`);
    } catch (err) {
      handleServerError(err);
      setSubmitting(false);
    }
  };

  const lineCount = codeSnippet ? codeSnippet.split('\n').length : 0;
  const charCount = codeSnippet ? codeSnippet.length : 0;

  const tabClass = (active) =>
    `px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
      active ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
    }`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className={ui.h1}>
          <Code2 className="w-6 h-6 text-indigo-500 dark:text-indigo-400" />
          Submit Code for AI Review
        </h1>
        <p className={`${ui.muted} mt-1`}>
          Paste your code or upload a source file. Analysis runs in the background; you'll be taken to the report
          right away and it updates live when the AI finishes.
        </p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-1 lg:grid-cols-3 gap-6" noValidate>
        <div className="lg:col-span-2 space-y-6">
          <div className={`${ui.card} p-6 space-y-5`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="title" className={ui.label}>
                  Review Title {inputMethod === 'paste' && <span className="text-rose-500">*</span>}
                </label>
                <input
                  id="title"
                  type="text"
                  {...register('title', {
                    validate: (v) => inputMethod === 'upload' || v.trim().length > 0 || 'Review title is required',
                    maxLength: { value: 200, message: 'Title must be at most 200 characters' },
                  })}
                  className={ui.input}
                  placeholder={inputMethod === 'upload' ? 'Defaults to the file name' : 'e.g. Express Auth Router Validation'}
                  aria-invalid={!!errors.title}
                />
                {errors.title && <p className={ui.fieldError}>{errors.title.message}</p>}
              </div>

              <div>
                <label htmlFor="language" className={ui.label}>
                  Programming Language <span className="text-rose-500">*</span>
                </label>
                <select
                  id="language"
                  {...register('language', { required: 'Language selection is required' })}
                  className={`${ui.input} cursor-pointer font-medium`}
                  aria-invalid={!!errors.language}
                >
                  {LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
                {errors.language && <p className={ui.fieldError}>{errors.language.message}</p>}
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Code Input Method</span>
                <div className="flex bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inputMethod === 'paste'}
                    onClick={() => {
                      setInputMethod('paste');
                      clearErrors();
                    }}
                    className={tabClass(inputMethod === 'paste')}
                  >
                    <FileCode className="w-3.5 h-3.5" /> Paste Code
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inputMethod === 'upload'}
                    onClick={() => {
                      setInputMethod('upload');
                      clearErrors();
                    }}
                    className={tabClass(inputMethod === 'upload')}
                  >
                    <FileCode className="w-3.5 h-3.5" /> Upload File
                  </button>
                </div>
              </div>

              {inputMethod === 'paste' ? (
                <div className="space-y-2">
                  <Controller
                    name="codeSnippet"
                    control={control}
                    rules={{
                      validate: (v) => {
                        if (inputMethod !== 'paste') return true;
                        if (!v || v.trim().length < 10) return 'Code must contain at least 10 characters';
                        if (v.length > MAX_CODE_CHARS) return `Code must be at most ${MAX_CODE_CHARS.toLocaleString()} characters`;
                        return true;
                      },
                    }}
                    render={({ field }) => (
                      <LazyCodeEditor
                        value={field.value}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        language={selectedLanguage}
                        minHeight="320px"
                        maxHeight="560px"
                        placeholder={`// Paste your ${selectedLanguage} code here...`}
                        ariaLabel="Code to review"
                      />
                    )}
                  />
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-1 font-mono">
                    <span>Lines: {lineCount}</span>
                    <span className={charCount > MAX_CODE_CHARS ? 'text-rose-500' : ''}>
                      Characters: {charCount.toLocaleString()} / {MAX_CODE_CHARS.toLocaleString()}
                    </span>
                  </div>
                  {errors.codeSnippet && <p className={ui.fieldError}>{errors.codeSnippet.message}</p>}
                </div>
              ) : (
                <div className="space-y-3">
                  <FileUploadZone onFileLoaded={handleFileLoaded} onLanguageDetected={handleLanguageDetected} />
                  {uploadedFile && uploadPreview && (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Preview (the file is uploaded as-is; switch to Paste Code to edit it first):
                      </p>
                      <LazyCodeEditor value={uploadPreview} language={selectedLanguage} readOnly minHeight="160px" maxHeight="360px" />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {submissionError && (
            <div className={ui.errorBox} role="alert">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{submissionError}</span>
            </div>
          )}

          <button type="submit" disabled={submitting} className={`${ui.primaryButton} w-full py-3.5 text-sm`}>
            {submitting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" /> Submitting...
              </>
            ) : (
              <>
                <Send className="w-4 h-4" /> Submit for Code Review
              </>
            )}
          </button>
        </div>

        <div className="space-y-6">
          <div className={`${ui.card} p-6 space-y-4`}>
            <h3 className={ui.h2}>
              <Sparkles className="w-4 h-4 text-indigo-500 dark:text-indigo-400" /> Review Parameters
            </h3>
            <div className="space-y-3">
              {OPTIONS.map((opt) => {
                const Icon = opt.icon;
                return (
                  <label key={opt.name} className={`flex items-center justify-between p-3 ${ui.inset} cursor-pointer`}>
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-2">
                      <Icon className={`w-4 h-4 ${opt.color}`} /> {opt.label}
                    </span>
                    <input type="checkbox" {...register(opt.name)} className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer" />
                  </label>
                );
              })}
            </div>
          </div>

          <div className={`${ui.card} p-6 space-y-3`}>
            <h3 className={ui.h2}>
              <Users className="w-4 h-4 text-indigo-500 dark:text-indigo-400" /> Share to Team
            </h3>
            <select {...register('teamId')} className={`${ui.inputSm} cursor-pointer`} aria-label="Share to team" aria-invalid={!!errors.teamId}>
              <option value="">Private (only me)</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
            {errors.teamId && <p className={ui.fieldError}>{errors.teamId.message}</p>}
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {teams.length === 0 ? (
                <>
                  You are not in any team yet.{' '}
                  <Link to="/teams" className="text-indigo-500 dark:text-indigo-400 hover:underline">
                    Create one
                  </Link>{' '}
                  to share reviews on a board.
                </>
              ) : (
                'Shared reviews appear on the team board and members can comment on them.'
              )}
            </p>
          </div>
        </div>
      </form>
    </div>
  );
}
