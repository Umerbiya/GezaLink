import { PropertyCard } from '@/components/marketplace/property-card';
import type { PropertyCardData } from '@/lib/marketplace-types';

/**
 * Responsive listing grid. Empty/loading states are owned by the caller so this
 * stays a pure presentational server component.
 */
export function PropertyGrid({
  items,
  priorityCount = 4,
  headingLevel,
}: {
  items: PropertyCardData[];
  /** Number of leading cards to mark `priority` for LCP. */
  priorityCount?: number;
  /** Card heading level: `h2` straight under the page `h1`, `h3` (default) under a section heading. */
  headingLevel?: 'h2' | 'h3';
}) {
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {items.map((item, i) => (
        <PropertyCard key={item.id} data={item} priority={i < priorityCount} headingLevel={headingLevel} />
      ))}
    </div>
  );
}
