import { useState, useRef } from 'react';
import { UploadCloud, FileCode, AlertCircle, X } from 'lucide-react';
import { EXTENSION_LANGUAGES, MAX_UPLOAD_BYTES, UPLOAD_ACCEPT } from '../constants/languages';

/**
 * Drag-and-drop source file picker. Reads the file for preview and hands both the
 * text and the File object to the parent (which uploads the original bytes).
 */
export default function FileUploadZone({ onFileLoaded, onLanguageDetected }) {
  const [dragActive, setDragActive] = useState(false);
  const [fileMeta, setFileMeta] = useState(null);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);

  const processFile = (file) => {
    setError('');
    if (!file) return;

    if (file.size > MAX_UPLOAD_BYTES) {
      setError(`File is too large. Maximum size is ${MAX_UPLOAD_BYTES / 1024} KB.`);
      return;
    }

    const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
    const detectedLang = EXTENSION_LANGUAGES[ext];
    if (!detectedLang) {
      setError(`Unsupported file type. Supported: ${UPLOAD_ACCEPT.split(',').join(', ')}`);
      return;
    }

    if (onLanguageDetected) {
      onLanguageDetected(detectedLang);
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target.result;
      if (typeof content === 'string') {
        if (content.trim().length < 10) {
          setError('The uploaded file appears to be empty or contains fewer than 10 characters.');
          return;
        }
        setFileMeta({ name: file.name, size: (file.size / 1024).toFixed(1) + ' KB', ext });
        onFileLoaded(content, file.name, file);
      }
    };
    reader.onerror = () => setError('Failed to read file content.');
    reader.readAsText(file);
  };

  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      processFile(e.target.files[0]);
    }
  };

  const clearFile = () => {
    setFileMeta(null);
    setError('');
    onFileLoaded('', '', null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="space-y-3">
      {fileMeta ? (
        <div className="bg-slate-100 dark:bg-slate-950 border border-indigo-500/40 rounded-xl p-4 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-indigo-600/20 text-indigo-400 rounded-lg">
              <FileCode className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                {fileMeta.name}
                <span className="text-[10px] px-2 py-0.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded-full">
                  Loaded
                </span>
              </p>
              <p className="text-xs text-slate-400">{fileMeta.size}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={clearFile}
            className="p-2 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors"
            title="Remove File"
            aria-label="Remove file"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      ) : (
        <div
          onDragEnter={handleDrag}
          onDragOver={handleDrag}
          onDragLeave={handleDrag}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          role="button"
          tabIndex={0}
          aria-label="Upload a source code file"
          className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all flex flex-col items-center justify-center space-y-3 ${
            dragActive
              ? 'border-indigo-500 bg-indigo-600/10'
              : 'border-slate-300 bg-slate-50 hover:border-slate-400 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-slate-700 dark:hover:bg-slate-950'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            onChange={handleFileChange}
            accept={UPLOAD_ACCEPT}
            className="hidden"
          />
          <div className="p-3 bg-indigo-600/10 text-indigo-400 border border-indigo-500/20 rounded-2xl">
            <UploadCloud className="w-8 h-8" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Click to upload or drag & drop a code file
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Supports: {UPLOAD_ACCEPT.split(',').join(' ')} (max {MAX_UPLOAD_BYTES / 1024} KB)
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
