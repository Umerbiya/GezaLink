import type { ComponentType } from 'react';

/**
 * Structural type matching a Lucide icon component. Avoids depending on
 * lucide-react-native's exported types while still constraining the props we use.
 */
export type IconComponent = ComponentType<{
  size?: number;
  color?: string;
  strokeWidth?: number;
}>;
