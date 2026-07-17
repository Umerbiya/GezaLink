'use client';

// A clickable KPI tile that doubles as a filter trigger — the number shown
// always matches exactly what clicking it filters the table to. Shared across
// list pages (Users, Brokers, ...) so every entity's list gets the same
// scannable-stats-as-filters pattern for free.

interface StatTileProps {
  label: string;
  value: number;
  icon: React.ComponentType<{ className?: string }>;
  tone: 'neutral' | 'emerald' | 'amber' | 'red';
  active: boolean;
  onClick: () => void;
}

const TONE_CLASSES: Record<StatTileProps['tone'], string> = {
  neutral: 'text-foreground bg-muted',
  emerald: 'text-emerald-600 bg-emerald-500/10 dark:text-emerald-400',
  amber: 'text-amber-600 bg-amber-500/10 dark:text-amber-400',
  red: 'text-red-600 bg-red-500/10 dark:text-red-400',
};

export function StatTile({ label, value, icon: Icon, tone, active, onClick }: StatTileProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex items-center gap-3 rounded-xl p-3.5 text-left ring-1 transition-all ${
        active
          ? 'bg-card ring-primary/40 shadow-sm'
          : 'bg-card ring-foreground/10 hover:ring-foreground/20'
      }`}
    >
      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${TONE_CLASSES[tone]}`}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0">
        <p className="text-xl font-semibold tabular-nums leading-none text-foreground">{value.toLocaleString()}</p>
        <p className="mt-1 text-xs text-muted-foreground truncate">{label}</p>
      </div>
    </button>
  );
}
