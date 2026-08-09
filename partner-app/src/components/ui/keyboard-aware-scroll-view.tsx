import { KeyboardAwareScrollView, type KeyboardAwareScrollViewProps } from 'react-native-keyboard-controller';

/**
 * Standard scroll container for every form screen. Auto-scrolls the focused
 * `TextInput` clear of the keyboard (including re-scrolling as it grows/shrinks
 * with autocomplete bars) on both platforms — replacing the old
 * `KeyboardAvoidingView` + `ScrollView` pairing, which only worked on iOS and
 * never scrolled a focused field into view on its own.
 */
export function FormScrollView({
  keyboardShouldPersistTaps = 'handled',
  showsVerticalScrollIndicator = false,
  bottomOffset = 24,
  ...rest
}: KeyboardAwareScrollViewProps) {
  return (
    <KeyboardAwareScrollView
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
      showsVerticalScrollIndicator={showsVerticalScrollIndicator}
      bottomOffset={bottomOffset}
      {...rest}
    />
  );
}
