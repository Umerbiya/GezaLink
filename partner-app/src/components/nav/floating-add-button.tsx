import { useRouter } from 'expo-router';
import { Plus } from 'lucide-react-native';
import React from 'react';
import { Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Primary create action. Floats bottom-right on every breakpoint, above the
 * drawer/backdrop, and routes straight to the new-listing flow (the only global
 * create action in partner-app). Press feedback uses the app's `active:` scale
 * convention.
 */
export function FloatingAddButton() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  return (
    <Pressable
      onPress={() => router.push('/listing/new')}
      accessibilityRole="button"
      accessibilityLabel="Add listing"
      style={{
        position: 'absolute',
        right: 20,
        bottom: insets.bottom + 20,
        // Subtle emerald elevation — soft, not heavy.
        shadowColor: '#0E7A57',
        shadowOpacity: 0.28,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 6 },
        elevation: 6,
        zIndex: 50,
      }}
      className="h-14 w-14 items-center justify-center rounded-full bg-nav-accent active:scale-95"
    >
      <Plus size={26} color="#FFFFFF" strokeWidth={2.5} />
    </Pressable>
  );
}
