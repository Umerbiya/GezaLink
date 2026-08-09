import { FileText } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';

import { EmptyState } from '@/components/ui/states';
import { Heading } from '@/components/ui/typography';
import { useThemeColors } from '@/providers/theme-provider';

/**
 * Offers — Send Offer & negotiation. Placeholder for the upcoming feature; wired
 * into the nav shell now so the destination exists. The nav chrome (sidebar /
 * top bar) is provided by `<NavShell>`, so this screen owns no header of its own.
 */
export default function Offers() {
  const colors = useThemeColors();
  return (
    <View className="flex-1 bg-neutral-bg">
      <View className="px-5 pt-3">
        <Heading level="h2">Offers</Heading>
      </View>
      <EmptyState
        title="Offers are coming soon"
        message="Send offers to owners and negotiate deals right here. We're putting the finishing touches on it."
        icon={<FileText size={24} color={colors.nav.accent} strokeWidth={2} />}
      />
    </View>
  );
}
