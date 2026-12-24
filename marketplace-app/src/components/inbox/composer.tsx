import { Image } from 'expo-image';
import { Camera, ImagePlus, SendHorizontal, ShieldAlert, X } from 'lucide-react-native';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActionSheetIOS, Alert, Linking, Platform, Pressable, TextInput, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Caption } from '@/components/ui/typography';
import { detectHint } from '@/lib/message-hint';
import { takeRecovered } from '@/lib/pending-capture';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { pickChatPhotos, recoveredChatPhotos, takeChatPhoto, type ChatPhoto } from '@/services/api/chat-media';
import { useThemeColors } from '@/theme/use-theme-colors';

export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_PHOTOS = 5;

/**
 * The message box (S5.6). It sits at the bottom of a screen whose parent is a keyboard-avoiding view, so the list above shrinks and the box
 * stays on top of the keyboard; the home-indicator padding is dropped while the keyboard is open. Photos come from the library (several at
 * once) or the camera, up to five, with previews and a remove button; text grows with the line count to a cap. The safety hint is a gentle
 * line, never a block, while the draft holds a phone number or a payment request.
 */
export function Composer({
  value,
  onChange,
  photos,
  onPhotos,
  onSend,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  photos: ChatPhoto[];
  onPhotos: (next: ChatPhoto[]) => void;
  onSend: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { id: conversationId } = useLocalSearchParams<{ id: string }>();
  useEffect(() => {
    const assets = takeRecovered('chat', conversationId);
    if (assets) void recoveredChatPhotos(assets).then((got) => onPhotos([...photos, ...got].slice(0, MAX_PHOTOS)));
    // once, when the thread opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const keyboardOpen = useKeyboardState((s) => s.isVisible);
  const [height, setHeight] = useState(40);
  const hint = detectHint(value);
  const canSend = (value.trim().length > 0 || photos.length > 0) && value.length <= MAX_MESSAGE_LENGTH && !disabled;
  const left = MAX_MESSAGE_LENGTH - value.length;

  const add = async (source: 'library' | 'camera') => {
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) return;
    const picked = source === 'library' ? await pickChatPhotos(room) : await takeChatPhoto(conversationId);
    if (picked === null) {
      Alert.alert(t('inbox.composer.attach'), t(source === 'library' ? 'inbox.composer.noLibrary' : 'inbox.composer.noCamera'), [
        { text: t('inbox.cancel'), style: 'cancel' },
        { text: 'Settings', onPress: () => void Linking.openSettings().catch(() => {}) },
      ]);
      return;
    }
    if (picked.length) onPhotos([...photos, ...picked].slice(0, MAX_PHOTOS));
  };

  const chooseSource = () => {
    const options = [t('inbox.composer.camera'), t('inbox.composer.library'), t('inbox.cancel')];
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({ options, cancelButtonIndex: 2, title: t('inbox.composer.attach') }, (i) => {
        if (i === 0) void add('camera');
        else if (i === 1) void add('library');
      });
      return;
    }
    Alert.alert(t('inbox.composer.attach'), undefined, [
      { text: options[0]!, onPress: () => void add('camera') },
      { text: options[1]!, onPress: () => void add('library') },
      { text: options[2]!, style: 'cancel' },
    ]);
  };

  return (
    <View
      className="border-t border-card-border bg-card-bg px-3 pt-2"
      style={{ paddingBottom: keyboardOpen ? 8 : Math.max(insets.bottom, 8) }}
    >
      {hint ? (
        <View accessibilityLiveRegion="polite" className="mb-2 flex-row items-start gap-2 rounded-xl bg-gold-bg px-3 py-2">
          <ShieldAlert size={16} color={colors.gold} strokeWidth={2} />
          <Caption className="flex-1 text-gold">{t(`inbox.hint.${hint}` as MessageKey)}</Caption>
        </View>
      ) : null}
      {photos.length > 0 ? (
        <View className="mb-2 flex-row gap-2">
          {photos.map((p, i) => (
            <View key={p.uri}>
              <Image source={{ uri: p.uri }} style={{ width: 56, height: 56, borderRadius: 10 }} contentFit="cover" />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('inbox.composer.removePhoto')}
                onPress={() => onPhotos(photos.filter((_, j) => j !== i))}
                hitSlop={8}
                className="absolute -right-1.5 -top-1.5 h-5 w-5 items-center justify-center rounded-full bg-ink"
              >
                <X size={12} color={colors.white} strokeWidth={3} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <View className="flex-row items-end gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('inbox.composer.attach')}
          onPress={chooseSource}
          disabled={photos.length >= MAX_PHOTOS}
          hitSlop={6}
          className="h-11 w-11 items-center justify-center rounded-full"
          style={({ pressed }) => ({ opacity: photos.length >= MAX_PHOTOS ? 0.4 : pressed ? 0.6 : 1 })}
        >
          {photos.length === 0 ? <Camera size={22} color={colors.ink.secondary} strokeWidth={2} /> : <ImagePlus size={22} color={colors.ink.secondary} strokeWidth={2} />}
        </Pressable>
        <TextInput
          value={value}
          onChangeText={onChange}
          onContentSizeChange={(e) => setHeight(Math.min(Math.max(e.nativeEvent.contentSize.height, 40), 120))}
          placeholder={t('inbox.composer.placeholder')}
          placeholderTextColor={colors.ink.muted}
          accessibilityLabel={t('inbox.composer.placeholder')}
          multiline
          maxLength={MAX_MESSAGE_LENGTH + 100}
          style={{ height: height + 8, color: colors.ink.DEFAULT, fontSize: 16, paddingTop: 8, paddingBottom: 8, paddingHorizontal: 14 }}
          className="flex-1 rounded-2xl bg-neutral-bg"
          textAlignVertical="center"
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('inbox.composer.send')}
          accessibilityState={{ disabled: !canSend }}
          onPress={onSend}
          disabled={!canSend}
          className="h-11 w-11 items-center justify-center rounded-full bg-brand-primary"
          style={({ pressed }) => ({ opacity: !canSend ? 0.4 : pressed ? 0.8 : 1 })}
        >
          <SendHorizontal size={20} color={colors.white} strokeWidth={2.2} />
        </Pressable>
      </View>
      {left < 200 ? (
        <Caption className={left < 0 ? 'mt-1 text-right text-danger' : 'mt-1 text-right text-ink-muted'}>{t('inbox.composer.left', { count: left })}</Caption>
      ) : null}
    </View>
  );
}
