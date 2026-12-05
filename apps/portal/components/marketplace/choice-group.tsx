'use client';

import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';

export interface Choice<V extends string> {
  value: V;
  label: React.ReactNode;
  /** Accessible name when `label` is an icon or abbreviation. */
  ariaLabel?: string;
}

const itemClass =
  'h-10 min-w-12 border border-border bg-background px-4 text-sm text-foreground hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90 data-pressed:border-primary data-pressed:bg-primary data-pressed:text-primary-foreground';

/**
 * Pressed-state button group for filter values (bedrooms, purpose, property type). One shape for
 * both modes: `single` always keeps one value selected (pressing the active one is a no-op, "Any"
 * is a value of its own); `multiple` toggles members. `aria-pressed` and the focus ring come from
 * the toggle primitive. `allowEmpty` lets single mode be cleared by pressing the active item, for
 * a field that is optional (the offer sheet's occupant type).
 */
export function ChoiceGroup<V extends string>({
  choices,
  value,
  onChange,
  multiple = false,
  pill = false,
  allowEmpty = false,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: {
  choices: Choice<V>[];
  value: V[];
  onChange: (next: V[]) => void;
  multiple?: boolean;
  pill?: boolean;
  allowEmpty?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  return (
    <ToggleGroup
      // The primitive writes `aria-orientation`, which `role="group"` does not allow (axe: aria-allowed-attr); a toolbar does, and
      // a row of pressed-state buttons with arrow-key movement is what a toolbar is.
      role="toolbar"
      multiple={multiple}
      value={value}
      onValueChange={(next) => {
        // Single mode: pressing the active item reports []; keep the selection instead.
        if (!multiple && !allowEmpty && next.length === 0) return;
        onChange(next as V[]);
      }}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      spacing={2}
      className={cn('w-full flex-wrap', className)}
    >
      {choices.map((c) => (
        <ToggleGroupItem
          key={c.value}
          value={c.value}
          aria-label={c.ariaLabel}
          className={cn(itemClass, pill ? 'rounded-full' : 'rounded-lg')}
        >
          {c.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
