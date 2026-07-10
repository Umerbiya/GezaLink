import { ShieldAlert } from 'lucide-react';

/**
 * Persistent banner shown to a BLOCKED staff account (pr.web-portal §1.5, §2.3).
 * A blocked user keeps read access to their history but every write is rejected
 * server-side (assertActiveAssignment). This makes the state legible so they
 * don't mistake failed writes for bugs.
 */
export function BlockedBanner() {
  return (
    <div
      role="alert"
      className="flex items-center gap-2 border-b border-red-500/30 bg-red-500/10 px-6 py-2.5 text-sm text-red-600 dark:text-red-400"
    >
      <ShieldAlert className="h-4 w-4 shrink-0" strokeWidth={2} />
      <span>
        Your access has been <strong>blocked</strong>. You can view your history, but new actions
        are disabled. Contact your administrator to restore access.
      </span>
    </div>
  );
}
