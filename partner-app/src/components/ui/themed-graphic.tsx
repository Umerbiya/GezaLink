import type { StyleProp, ViewStyle } from 'react-native';
import type { SvgProps } from 'react-native-svg';

import { graphics, type GraphicName } from '@/constants/assets';
import { useTheme } from '@/providers/theme-provider';

export interface ThemedGraphicProps extends Omit<SvgProps, 'width' | 'height' | 'style'> {
  /** Registry key, e.g. "brand-icon" or "splash-footer". */
  name: GraphicName;
  width?: number;
  height?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Renders a registered graphic (see `@/constants/assets`), automatically choosing
 * the light or dark variant from the active theme. Extra SvgProps (e.g. `color`,
 * `fill`) pass through to the underlying SVG component.
 */
export function ThemedGraphic({ name, width, height, style, ...svgProps }: ThemedGraphicProps) {
  const { isDark } = useTheme();
  const graphic = graphics[name];
  const Svg = isDark ? graphic.dark : graphic.light;
  return <Svg width={width} height={height} style={style} {...svgProps} />;
}
