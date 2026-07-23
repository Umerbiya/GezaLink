'use client';

import { useState } from 'react';
import { Car, Zap, Droplets, MoveVertical, ShieldCheck, Sun, Sofa, Plus, type LucideIcon } from 'lucide-react';

type AmenityFlags = {
  has_parking?: boolean;
  has_generator?: boolean;
  has_water_tank?: boolean;
  has_elevator?: boolean;
  has_security_guard?: boolean;
  has_balcony_terrace?: boolean;
  is_furnished?: boolean;
};

const CONFIG: { key: keyof AmenityFlags; label: string; icon: LucideIcon }[] = [
  { key: 'has_parking', label: 'Parking', icon: Car },
  { key: 'has_generator', label: 'Backup generator', icon: Zap },
  { key: 'has_water_tank', label: 'Water tank', icon: Droplets },
  { key: 'has_elevator', label: 'Elevator', icon: MoveVertical },
  { key: 'has_security_guard', label: 'Security guard', icon: ShieldCheck },
  { key: 'has_balcony_terrace', label: 'Balcony / terrace', icon: Sun },
  { key: 'is_furnished', label: 'Furnished', icon: Sofa },
];

const LIMIT = 6;

/** Icon grid of the listing's amenities, with a "+N more" expander. */
export function AmenitiesGrid({ flags }: { flags: AmenityFlags }) {
  const [expanded, setExpanded] = useState(false);
  const items = CONFIG.filter((c) => flags[c.key]);
  if (items.length === 0) return null;

  const shown = expanded ? items : items.slice(0, LIMIT);
  const rest = items.length - LIMIT;

  return (
    <section>
      <h2 className="mb-4 text-lg font-semibold">Amenities</h2>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {shown.map((a) => (
          <li
            key={a.label}
            className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-3 text-sm font-medium"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-light text-brand">
              <a.icon className="size-4" />
            </span>
            {a.label}
          </li>
        ))}
      </ul>
      {rest > 0 && !expanded && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"
        >
          <Plus className="size-4" /> {rest} more
        </button>
      )}
    </section>
  );
}
