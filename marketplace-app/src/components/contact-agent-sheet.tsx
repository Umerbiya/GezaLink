import { BadgeCheck, Check, Lock, MessageCircle, Phone, Send, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  View,
} from 'react-native';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { isValidEthiopianPhone } from '@/lib/phone';
import { trackEvent } from '@/lib/telemetry';
import { getFullName, getPhone } from '@/lib/user';
import { useApplications } from '@/providers/applications-provider';
import { useAuth } from '@/providers/auth-provider';
import { submitLead } from '@/services/leads';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { RevealedContact } from '@/types/lead';
import type { Property } from '@/types/property';

export interface ContactAgentSheetProps {
  visible: boolean;
  onClose: () => void;
  property: Property;
}

const openUrl = (url?: string) => {
  if (!url) return;
  Linking.openURL(url).catch(() => Alert.alert('Unable to open link', 'Please try again later.'));
};

/**
 * Anti-Leak lead-capture modal (project.md §2.6). Collects a qualified lead,
 * auto-fills from the signed-in user's profile, then reveals the SubCity contact
 * channels once the application is sent.
 */
export function ContactAgentSheet({ visible, onClose, property }: ContactAgentSheetProps) {
  const colors = useThemeColors();
  const { user } = useAuth();
  const { addApplication } = useApplications();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [allowDirectCall, setAllowDirectCall] = useState(false);
  const [tcAccepted, setTcAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [reveal, setReveal] = useState<RevealedContact | null>(null);

  // Auto-fill when the sheet opens from the verified profile (project.md §2.6.8.B).
  // Deferred via a microtask so the fill lands outside the synchronous effect body.
  useEffect(() => {
    if (!visible || !user) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const fullName = getFullName(user);
      const userPhone = getPhone(user);
      if (fullName) setName((prev) => prev || fullName);
      if (userPhone) setPhone((prev) => prev || userPhone);
      if (user.email) setEmail((prev) => prev || user.email || '');
    });
    return () => {
      active = false;
    };
  }, [visible, user]);

  const resetAndClose = () => {
    onClose();
  };

  const handleSubmit = async () => {
    setError(undefined);
    setSubmitting(true);
    const result = await submitLead(
      {
        listingId: property.id,
        name,
        phone,
        email: email.trim() || undefined,
        notes: notes.trim() || undefined,
        allowDirectCall,
        tcAccepted,
      },
      property.listedBy,
    );
    setSubmitting(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }
    addApplication({
      listingId: property.id,
      listingTitle: property.title,
      listingImage: property.coverImage,
      subcity: property.subcity,
      city: property.city,
      price: property.price,
      priceUnit: property.priceUnit,
      allowDirectCall,
    });
    trackEvent({ name: 'contact_agent_submitted', listingId: property.id });
    setReveal(result.reveal ?? null);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={resetAndClose}>
      <View className="flex-1 justify-end bg-black/40">
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View className="max-h-[88%] rounded-t-card bg-neutral-bg pb-8">
            {/* Grabber + header */}
            <View className="items-center pt-3">
              <View className="h-1 w-10 rounded-full bg-card-border" />
            </View>
            <View className="flex-row items-center justify-between px-5 pb-2 pt-3">
              <Heading level="h3">{reveal ? 'Application Sent' : 'Contact Agent'}</Heading>
              <IconButton
                accessibilityLabel="Close"
                onPress={resetAndClose}
                icon={<X size={20} color={colors.ink.secondary} strokeWidth={2} />}
              />
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 8 }}
            >
              {reveal ? (
                <RevealPanel
                  reveal={reveal}
                  allowDirectCall={allowDirectCall}
                  onClose={resetAndClose}
                />
              ) : (
                <View className="gap-4">
                  <View className="flex-row items-start gap-2 rounded-field bg-brand-tint p-3">
                    <Lock size={16} color={colors.brand.primary} strokeWidth={2} />
                    <Body muted className="flex-1 text-[13px] leading-[19px]">
                      This is a high-value listing. Send a quick application and we&apos;ll connect
                      you directly with the agent.
                    </Body>
                  </View>

                  <InputField label="Full name" value={name} onChangeText={setName} autoCapitalize="words" />
                  <InputField
                    label="Phone number"
                    value={phone}
                    onChangeText={setPhone}
                    keyboardType="phone-pad"
                  />
                  <InputField
                    label="Email (optional)"
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                  <InputField
                    label="Notes / questions (optional)"
                    value={notes}
                    onChangeText={setNotes}
                    multiline
                  />

                  {/* Allow Direct Call toggle */}
                  <View className="flex-row items-center justify-between rounded-field border border-card-border bg-card-bg px-4 py-3">
                    <View className="flex-1 pr-3">
                      <Body className="text-[14px] font-semibold">Allow direct call</Body>
                      <Caption className="mt-0.5">Let the agent call you back sooner.</Caption>
                    </View>
                    <Switch
                      value={allowDirectCall}
                      onValueChange={setAllowDirectCall}
                      trackColor={{ true: colors.brand.primary, false: colors.card.border }}
                      thumbColor={colors.white}
                    />
                  </View>

                  {/* Mandatory T&C */}
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: tcAccepted }}
                    onPress={() => setTcAccepted((v) => !v)}
                    className="flex-row items-start gap-3"
                  >
                    <View
                      className={cn(
                        'mt-0.5 h-5 w-5 items-center justify-center rounded-[6px] border',
                        tcAccepted ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
                      )}
                    >
                      {tcAccepted ? <Check size={14} color={colors.white} strokeWidth={3} /> : null}
                    </View>
                    <Caption className="flex-1 leading-[17px]">
                      I agree to the platform terms and understand that bypassing the marketplace to
                      avoid fees may carry legal and financial penalties.
                    </Caption>
                  </Pressable>

                  {error ? <Caption className="text-danger">{error}</Caption> : null}

                  <Button
                    label="Send application"
                    size="lg"
                    loading={submitting}
                    disabled={!name.trim() || !isValidEthiopianPhone(phone) || !tcAccepted}
                    onPress={handleSubmit}
                  />
                </View>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

function RevealPanel({
  reveal,
  allowDirectCall,
  onClose,
}: {
  reveal: RevealedContact;
  allowDirectCall: boolean;
  onClose: () => void;
}) {
  const colors = useThemeColors();
  return (
    <View className="gap-4 pt-1">
      <View className="flex-row items-center gap-2 rounded-field bg-brand-tint p-3">
        <BadgeCheck size={18} color={colors.brand.primary} strokeWidth={2} />
        <Body className="flex-1 text-[13px] leading-[19px]">
          Your application was sent to {reveal.agentName}. You can now reach out directly.
        </Body>
      </View>

      <View className="gap-3">
        {reveal.whatsappUrl ? (
          <Button
            label="Chat on WhatsApp"
            variant="secondary"
            leftIcon={<MessageCircle size={18} color={colors.brand.dark} strokeWidth={2} />}
            onPress={() => openUrl(reveal.whatsappUrl)}
          />
        ) : null}
        {reveal.telegramUrl ? (
          <Button
            label="Message on Telegram"
            variant="secondary"
            leftIcon={<Send size={18} color={colors.brand.dark} strokeWidth={2} />}
            onPress={() => openUrl(reveal.telegramUrl)}
          />
        ) : null}
        {reveal.phone ? (
          <Button
            label={allowDirectCall ? `Call ${reveal.phone}` : `Call agent`}
            leftIcon={<Phone size={18} color={colors.white} strokeWidth={2} />}
            onPress={() => openUrl(`tel:${reveal.phone}`)}
          />
        ) : null}
      </View>

      <Button label="Done" variant="ghost" onPress={onClose} />
    </View>
  );
}
