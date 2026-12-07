import { Link } from 'react-router-dom';
import { Code2, PlusCircle } from 'lucide-react';
import ReviewBrowser from '../components/review/ReviewBrowser';
import { SOCKET_EVENTS } from '../services/socket';
import { ui } from '../components/ui/styles';

export default function History() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className={ui.h1}>
            <Code2 className="w-6 h-6 text-indigo-500 dark:text-indigo-400" />
            Code Review History
          </h1>
          <p className={`${ui.muted} mt-0.5`}>
            Search past AI reports by title, keywords, language, status, score range and date. Statuses update live.
          </p>
        </div>

        <Link to="/new-review" className={`${ui.primaryButton} self-start sm:self-auto`}>
          <PlusCircle className="w-4 h-4" /> New Review
        </Link>
      </div>

      <ReviewBrowser
        endpoint="/reviews"
        realtimeEvent={SOCKET_EVENTS.REVIEW_UPDATED}
        emptyHint="No code reviews matched your search. Submit a new review or reset your filters."
      />
    </div>
  );
}
