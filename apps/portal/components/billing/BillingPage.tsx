import type { ReactNode } from 'react';

/** The shell the three billing pages share (S4.1): a title, a line about it, and the refusal screen. */
export function BillingPage({ title, subtitle, children }: { title: string; subtitle: string; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-7xl animate-in fade-in slide-in-from-bottom-4 space-y-6 py-2 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {children}
    </div>
  );
}

export function BillingUnavailable({ what, code }: { what: string; code: string | undefined }) {
  return (
    <div className="mx-auto max-w-3xl py-10 text-center">
      <p className="text-sm font-medium text-foreground">{what} could not be loaded.</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {code === 'FORBIDDEN' || code === 'ASSIGNMENT_BLOCKED' ? 'Your account cannot read this right now.' : 'Try again in a moment.'}
      </p>
    </div>
  );
}
