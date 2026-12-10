import { Image, type ImageSource } from 'expo-image';
import type { ImageStyle, StyleProp, ViewStyle } from 'react-native';
import type { SvgProps } from 'react-native-svg';

import { graphics, type GraphicName } from '@/constants/assets';
import { useTheme } from '@/providers/theme-provider';

export interface ThemedGraphicProps extends Omit<SvgProps, 'width' | 'height' | 'style'> {
  /** Registry key, e.g. "empty-state-no-data" or "status-success-transaction". */
  name: GraphicName;
  width?: number;
  height?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Renders a registered graphic (see `@/constants/assets`), automatically choosing
 * the light or dark variant from the active theme. Transparently handles both SVG
 * (rendered as a component — extra SvgProps like `color`/`fill` pass through) and
 * PNG assets (rendered via expo-image).
 */
export function ThemedGraphic({ name, width, height, style, ...svgProps }: ThemedGraphicProps) {
  const { scheme } = useTheme();
  const graphic = graphics[name];

  if (graphic.kind === 'svg') {
    const Svg = scheme === 'dark' ? graphic.dark : graphic.light;
    return <Svg width={width} height={height} style={style} {...svgProps} />;
  }

  const source = scheme === 'dark' ? graphic.dark : graphic.light;
  return (
    <Image
      source={source as ImageSource}
      style={[{ width, height }, style] as StyleProp<ImageStyle>}
      contentFit="contain"
    />
  );
}
