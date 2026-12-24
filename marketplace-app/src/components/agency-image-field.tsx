import { Image } from 'expo-image';
import { ImageIcon } from 'lucide-react-native';
import { ActivityIndicator, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Body, Caption } from '@/components/ui/typography';
import { resolveMediaUrl } from '@/lib/media-url';
import { useTranslation } from '@/providers/locale-provider';
import type { AgencyImageKind } from '@/services/api/agency-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/** The agency logo or cover (dec-23 5.4): the picture as it is, and buttons to choose another or remove it. Saved with the form. */
export function AgencyImageField({
  kind,
  localUri,
  storageKey,
  uploading,
  disabled,
  onChoose,
  onRemove,
}: {
  kind: AgencyImageKind;
  localUri?: string;
  storageKey: string | null;
  uploading: boolean;
  disabled: boolean;
  onChoose: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const uri = localUri ?? (storageKey ? resolveMediaUrl(storageKey) : null);
  const size = kind === 'logo' ? { width: 96, height: 96 } : { width: '100%' as const, aspectRatio: 16 / 9 };
  const label = t(`agency.${kind}`);

  return (
    <View className="gap-2">
      <Body className="font-medium">{label}</Body>
      <View className="items-center justify-center overflow-hidden rounded-field border border-card-border bg-card-bg" style={size}>
        {uploading ? (
          <ActivityIndicator color={colors.brand.primary} />
        ) : uri ? (
          <Image source={{ uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" alt={label} />
        ) : (
          <ImageIcon size={24} color={colors.ink.muted} strokeWidth={2} />
        )}
      </View>
      <Caption>{t('agency.imageHint')}</Caption>
      <View className="flex-row gap-2">
        <Button label={t(storageKey ? 'agency.imageChange' : 'agency.imageChoose')} variant="secondary" disabled={disabled} onPress={onChoose} />
        {storageKey ? <Button label={t('agency.imageRemove')} variant="ghost" disabled={disabled} onPress={onRemove} /> : null}
      </View>
    </View>
  );
}
