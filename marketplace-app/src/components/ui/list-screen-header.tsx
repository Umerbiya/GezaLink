import type { ReactNode } from 'react';

import { ScreenHeader } from '@/components/ui/screen-header';

export interface ListScreenHeaderProps {
  title: string;
  onBack: () => void;
  /** Optional icon buttons rendered on the trailing edge (e.g. inbox, add). */
  rightActions?: ReactNode;
}

/**
 * Title bar for top-level list screens (My Listings, Appointments). A thin
 * preset over {@link ScreenHeader} with `bordered={false}` — the parent wraps
 * this together with a `FilterTabBar` inside one `bg-card-bg` panel so the
 * divider sits below the tabs, not between the title and the tabs.
 */
export function ListScreenHeader({ title, onBack, rightActions }: ListScreenHeaderProps) {
  return <ScreenHeader title={title} onBack={onBack} rightActions={rightActions} bordered={false} />;
}
