import { useEffect, useState } from 'react';
import { MessageSquare, Send, Trash2, Loader2, AlertCircle } from 'lucide-react';
import API, { getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useRealtimeEvent } from '../../hooks/useRealtime';
import { SOCKET_EVENTS } from '../../services/socket';
import { timeAgo } from '../../utils/review';
import { ui } from '../ui/styles';

const MAX_BODY = 5000;

const sortByDate = (list) => [...list].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

/** Discussion thread for a review; new comments from teammates arrive live. */
export default function CommentsPanel({ reviewId, maxLine }) {
  const { user } = useAuth();
  const toast = useToast();
  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [body, setBody] = useState('');
  const [line, setLine] = useState('');
  const [posting, setPosting] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    API.get(`/reviews/${reviewId}/comments`, { signal: controller.signal })
      .then((res) => setComments(sortByDate(res.data.data.comments || [])))
      .catch((err) => {
        if (!controller.signal.aborted) setError(getErrorMessage(err, 'Failed to load comments.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reviewId]);

  const addComment = (comment) =>
    setComments((prev) => (prev.some((c) => c.id === comment.id) ? prev : sortByDate([...prev, comment])));

  useRealtimeEvent(SOCKET_EVENTS.COMMENT_ADDED, (event) => {
    if (event?.reviewId === reviewId && event.comment?.id) addComment(event.comment);
  });

  const onSubmit = async (e) => {
    e.preventDefault();
    const text = body.trim();
    if (!text || posting) return;
    const lineNumber = line === '' ? null : Number(line);
    if (lineNumber !== null && (!Number.isInteger(lineNumber) || lineNumber < 0)) {
      toast.error('Line must be a whole number.');
      return;
    }
    setPosting(true);
    try {
      const res = await API.post(`/reviews/${reviewId}/comments`, {
        body: text,
        ...(lineNumber !== null ? { line: lineNumber } : {}),
      });
      addComment(res.data.data.comment);
      setBody('');
      setLine('');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to post comment.'));
    } finally {
      setPosting(false);
    }
  };

  const onDelete = async (commentId) => {
    if (!window.confirm('Delete this comment?')) return;
    setDeletingId(commentId);
    try {
      await API.delete(`/reviews/${reviewId}/comments/${commentId}`);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete comment.'));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className={`${ui.card} p-6 space-y-4`} aria-labelledby="comments-heading">
      <h2 id="comments-heading" className={ui.h2}>
        <MessageSquare className="w-4 h-4 text-indigo-500 dark:text-indigo-400" /> Discussion
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">({comments.length})</span>
      </h2>

      {loading ? (
        <div className="py-6 flex items-center justify-center text-indigo-500 dark:text-indigo-400">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
      ) : error ? (
        <div className={ui.errorBox} role="alert">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      ) : comments.length === 0 ? (
        <p className={ui.muted}>No comments yet. Start the discussion below.</p>
      ) : (
        <ul className="space-y-3">
          {comments.map((c) => (
            <li key={c.id} className={`${ui.inset} p-3 flex gap-3`}>
              {c.author?.profileImage ? (
                <img src={c.author.profileImage} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" />
              ) : (
                <div className="w-8 h-8 rounded-full bg-indigo-600/20 text-indigo-600 dark:text-indigo-300 flex items-center justify-center text-xs font-bold shrink-0">
                  {(c.author?.name || '?').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">{c.author?.name || 'Unknown'}</span>
                  {c.line !== null && c.line !== undefined && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-600/10 text-indigo-600 dark:text-indigo-300 text-[10px] font-mono">
                      line {c.line}
                    </span>
                  )}
                  <span className="text-[11px] text-slate-400" title={new Date(c.createdAt).toLocaleString()}>
                    {timeAgo(c.createdAt)}
                  </span>
                  {c.author?.id === user?.id && (
                    <button
                      type="button"
                      onClick={() => onDelete(c.id)}
                      disabled={deletingId === c.id}
                      className="ml-auto p-1 text-slate-400 hover:text-rose-500 rounded-md cursor-pointer disabled:opacity-50"
                      aria-label="Delete comment"
                      title="Delete comment"
                    >
                      {deletingId === c.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    </button>
                  )}
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words">{c.body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={onSubmit} className="space-y-2">
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={MAX_BODY}
          rows={3}
          placeholder="Add a comment..."
          aria-label="Comment"
          className={`${ui.inputSm} resize-y`}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onSubmit(e);
          }}
        />
        <div className="flex items-center gap-2">
          <input
            type="number"
            min="0"
            max={maxLine || undefined}
            value={line}
            onChange={(e) => setLine(e.target.value)}
            placeholder="Line (optional)"
            aria-label="Line number (optional)"
            className={`${ui.inputSm} w-36`}
          />
          <span className="text-[11px] text-slate-400 hidden sm:inline">Ctrl+Enter to post</span>
          <button type="submit" disabled={posting || !body.trim()} className={`${ui.primaryButton} ml-auto`}>
            {posting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Comment
          </button>
        </div>
      </form>
    </section>
  );
}
