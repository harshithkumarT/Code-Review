import { lazy, Suspense } from 'react';
import { Loader2 } from 'lucide-react';

const CodeEditor = lazy(() => import('./CodeEditor'));

const EditorFallback = ({ minHeight = '200px' }) => (
  <div
    style={{ minHeight }}
    className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 flex items-center justify-center"
  >
    <span className="flex items-center gap-2 text-xs text-indigo-500 dark:text-indigo-400">
      <Loader2 className="w-4 h-4 animate-spin" /> Loading editor...
    </span>
  </div>
);

/** CodeEditor behind React.lazy so CodeMirror ships in its own on-demand chunk. */
export default function LazyCodeEditor(props) {
  return (
    <Suspense fallback={<EditorFallback minHeight={props.minHeight} />}>
      <CodeEditor {...props} />
    </Suspense>
  );
}
