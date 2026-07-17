import { PhoneCall, ClipboardCheck, Home, CalendarCheck, Check } from 'lucide-react';
import { cn } from '@/lib/utils';

// Call Center pipeline stepper (pr.md Stage 3→6): Contact → Qualify → Availability
// → Schedule. Pure presentational — pass the lead status (or the 'contact'
// sentinel for a not-yet-converted contact attempt) and it highlights where the
// operator is. Shared across the attempt-detail, lead, and scheduling screens so
// every step of the flow shows the same progress bar.

type StepIcon = React.ComponentType<{ className?: string }>;

const STEPS: { label: string; hint: string; icon: StepIcon }[] = [
  { label: 'Contact', hint: 'Convert to lead', icon: PhoneCall },
  { label: 'Qualify', hint: 'Tenant details', icon: ClipboardCheck },
  { label: 'Availability', hint: 'Confirm property', icon: Home },
  { label: 'Schedule', hint: 'Book showing', icon: CalendarCheck },
];

/**
 * Index of the step currently in progress; every step before it is complete.
 * 4 (== STEPS.length) means the pipeline through scheduling is done.
 */
export function pipelineIndex(status: string): number {
  if (status === 'contact') return 0;
  if (['new', 'unlocked', 'contacted'].includes(status)) return 1;
  if (status === 'qualified') return 2;
  if (status === 'availability_confirmed') return 3;
  return 4; // showing_scheduled / negotiating / … / archived
}

export function PipelineProgress({ status, className }: { status: string; className?: string }) {
  const current = pipelineIndex(status);

  return (
    <nav
      aria-label="Call Center pipeline"
      className={cn('rounded-xl border border-border bg-card px-4 py-4 sm:px-6', className)}
    >
      <ol className="flex items-start">
        {STEPS.map((step, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'upcoming';
          const Icon = step.icon;
          return (
            <li key={step.label} className="relative flex flex-1 flex-col items-center">
              {/* Connector into this step (skips the first). Filled once we've reached it. */}
              {i > 0 && (
                <span
                  aria-hidden
                  className={cn(
                    'absolute left-[-50%] right-1/2 top-5 h-0.5 -translate-y-1/2 rounded-full transition-colors duration-300',
                    i <= current ? 'bg-primary' : 'bg-border',
                  )}
                />
              )}

              <span
                className={cn(
                  'relative z-10 flex h-10 w-10 items-center justify-center rounded-full border-2 transition-colors duration-300',
                  state === 'done' && 'border-primary bg-primary text-primary-foreground',
                  state === 'current' && 'border-primary bg-primary/10 text-primary ring-4 ring-primary/10',
                  state === 'upcoming' && 'border-border bg-card text-muted-foreground',
                )}
              >
                {state === 'done' ? <Check className="h-5 w-5" /> : <Icon className="h-[18px] w-[18px]" />}
              </span>

              <span className="mt-2 flex flex-col items-center text-center">
                <span
                  className={cn(
                    'text-xs font-medium sm:text-sm',
                    state === 'upcoming' ? 'text-muted-foreground' : 'text-foreground',
                  )}
                >
                  {step.label}
                </span>
                <span className="mt-0.5 hidden text-[11px] text-muted-foreground sm:block">{step.hint}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
