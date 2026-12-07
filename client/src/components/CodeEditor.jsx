import { useEffect, useMemo, useState } from 'react';
import CodeMirror, { EditorView } from '@uiw/react-codemirror';
import { oneDark } from '@codemirror/theme-one-dark';
import { useTheme } from '../context/ThemeContext';

const legacy = (load) => async () => {
  const [{ StreamLanguage }, mode] = await Promise.all([import('@codemirror/language'), load()]);
  return StreamLanguage.define(mode);
};

/**
 * Review language (backend enum) -> lazily imported CodeMirror language support.
 * Each grammar is its own chunk, so opening a Python review never downloads PHP.
 */
const LANGUAGE_LOADERS = {
  JavaScript: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true })),
  TypeScript: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true, typescript: true })),
  Python: () => import('@codemirror/lang-python').then((m) => m.python()),
  Java: () => import('@codemirror/lang-java').then((m) => m.java()),
  Kotlin: legacy(() => import('@codemirror/legacy-modes/mode/clike').then((m) => m.kotlin)),
  C: () => import('@codemirror/lang-cpp').then((m) => m.cpp()),
  'C++': () => import('@codemirror/lang-cpp').then((m) => m.cpp()),
  'C#': legacy(() => import('@codemirror/legacy-modes/mode/clike').then((m) => m.csharp)),
  Go: () => import('@codemirror/lang-go').then((m) => m.go()),
  Rust: () => import('@codemirror/lang-rust').then((m) => m.rust()),
  Ruby: legacy(() => import('@codemirror/legacy-modes/mode/ruby').then((m) => m.ruby)),
  // `plain` parses bare PHP code without requiring an opening <?php tag.
  PHP: () => import('@codemirror/lang-php').then((m) => m.php({ plain: true })),
  Swift: legacy(() => import('@codemirror/legacy-modes/mode/swift').then((m) => m.swift)),
  SQL: () => import('@codemirror/lang-sql').then((m) => m.sql()),
};

const languageCache = new Map(); // language -> Promise<Extension>

const loadLanguage = (language) => {
  const loader = LANGUAGE_LOADERS[language];
  if (!loader) return Promise.resolve(null);
  if (!languageCache.has(language)) {
    languageCache.set(
      language,
      loader().catch((err) => {
        languageCache.delete(language); // allow a retry after a transient chunk-load failure
        console.warn(`Failed to load ${language} syntax highlighting:`, err);
        return null;
      })
    );
  }
  return languageCache.get(language);
};

const baseTheme = EditorView.theme({
  '&': { fontSize: '12px' },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    lineHeight: '1.6',
  },
  '&.cm-focused': { outline: 'none' },
});

/**
 * Syntax-highlighted code editor/viewer. Loaded lazily (see LazyCodeEditor) so
 * CodeMirror stays out of the initial bundle.
 */
export default function CodeEditor({
  value,
  onChange,
  onBlur,
  language,
  readOnly = false,
  height,
  minHeight = '200px',
  maxHeight,
  placeholder,
  className = '',
  ariaLabel,
}) {
  const { theme } = useTheme();
  const [loaded, setLoaded] = useState({ language: null, extension: null });

  useEffect(() => {
    let active = true;
    loadLanguage(language).then((extension) => {
      if (active) setLoaded({ language, extension });
    });
    return () => {
      active = false;
    };
  }, [language]);

  // Plain text until the grammar for the *current* language has arrived.
  const languageExtension = loaded.language === language ? loaded.extension : null;

  const extensions = useMemo(() => {
    const exts = [baseTheme, EditorView.lineWrapping];
    if (languageExtension) exts.push(languageExtension);
    if (ariaLabel) exts.push(EditorView.contentAttributes.of({ 'aria-label': ariaLabel }));
    return exts;
  }, [languageExtension, ariaLabel]);

  return (
    <CodeMirror
      value={value ?? ''}
      onChange={onChange}
      onBlur={onBlur}
      extensions={extensions}
      theme={theme === 'dark' ? oneDark : 'light'}
      readOnly={readOnly}
      editable={!readOnly}
      height={height}
      minHeight={minHeight}
      maxHeight={maxHeight}
      placeholder={placeholder}
      className={`rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 ${className}`}
      basicSetup={{
        lineNumbers: true,
        foldGutter: true,
        highlightActiveLine: !readOnly,
        highlightActiveLineGutter: !readOnly,
        autocompletion: false,
        searchKeymap: true,
        tabSize: 2,
      }}
    />
  );
}
