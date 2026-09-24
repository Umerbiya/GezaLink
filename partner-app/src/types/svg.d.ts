// `.svg` files are imported as React components via react-native-svg-transformer
// (see metro.config.js). This ambient declaration types those default imports.
declare module '*.svg' {
  import type React from 'react';
  import type { SvgProps } from 'react-native-svg';

  const content: React.FC<SvgProps>;
  export default content;
}
