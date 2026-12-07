import { Menu, Sparkles, Wifi, WifiOff, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRealtime } from '../../hooks/useRealtime';

const LIVE_STATUS = {
  connected: { label: 'Live', icon: Wifi, className: 'text-emerald-600 dark:text-emerald-400' },
  connecting: { label: 'Connecting', icon: Loader2, spin: true, className: 'text-amber-600 dark:text-amber-400' },
  disconnected: { label: 'Offline', icon: WifiOff, className: 'text-slate-400' },
};

export default function Navbar({ setMobileOpen }) {
  const { user } = useAuth();
  const { status } = useRealtime();
  const live = LIVE_STATUS[status] || LIVE_STATUS.disconnected;
  const LiveIcon = live.icon;

  return (
    <header className="sticky top-0 z-20 backdrop-blur px-6 py-3.5 flex items-center justify-between transition-colors duration-300 bg-white/80 border-b border-slate-200 dark:bg-slate-900/80 dark:border-slate-800/80">
      <div className="flex items-center space-x-3">
        <button
          onClick={() => setMobileOpen(true)}
          aria-label="Open navigation"
          className="md:hidden p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/60"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="hidden sm:flex items-center space-x-2 text-xs text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-950 px-3 py-1.5 rounded-full border border-slate-200 dark:border-slate-800">
          <Sparkles className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
          <span>AI Model: <strong className="text-slate-700 dark:text-slate-200">Gemini 1.5 Pro</strong></span>
        </div>
      </div>

      <div className="flex items-center space-x-4">
        <span
          className={`flex items-center gap-1.5 text-[11px] font-semibold ${live.className}`}
          title={status === 'connected' ? 'Real-time notifications are on' : 'Real-time notifications are reconnecting'}
          role="status"
        >
          <LiveIcon className={`w-4 h-4 ${live.spin ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">{live.label}</span>
        </span>

        <div className="flex items-center space-x-3 border-l border-slate-200 dark:border-slate-800 pl-4">
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 hidden sm:inline-block">
            {user?.name}
          </span>
          <img
            src={user?.profileImage}
            alt={user?.name}
            className="w-8 h-8 rounded-full border border-indigo-500/40 object-cover"
          />
        </div>
      </div>
    </header>
  );
}
