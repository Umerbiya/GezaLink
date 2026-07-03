import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useThemeColors } from '@/theme/use-theme-colors';

function Para({ children }: { children: string }) {
  return <Body muted className="leading-[22px]">{children}</Body>;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-2">
      <Heading level="h3">{title}</Heading>
      {children}
    </View>
  );
}

export default function LegalScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const showTerms = tab === 'terms';

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">{showTerms ? 'Terms & Conditions' : 'Privacy Policy'}</Heading>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 20 }}>
        <View className="rounded-field bg-brand-tint p-3">
          <Caption className="leading-[17px] text-ink-secondary">
            This is a template covering how KirayLink handles your data and use of the platform. It
            should be reviewed by legal counsel before public release.
          </Caption>
        </View>

        {showTerms ? (
          <>
            <Section title="1. Using KirayLink">
              <Para>
                KirayLink connects tenants with property owners, brokers, and SubCity offices in
                Ethiopia. You agree to use the platform lawfully and to provide accurate information
                when contacting agents or requesting showings.
              </Para>
            </Section>
            <Section title="2. Anti-bypass policy">
              <Para>
                For high-value listings, the platform mediates contact between you and the agent. By
                submitting an application you accept that circumventing the marketplace to avoid
                platform fees — for example arranging a deal off-platform after being connected — may
                carry legal and financial penalties, and that related funds may be frozen pending
                dispute resolution.
              </Para>
            </Section>
            <Section title="3. Listings & accuracy">
              <Para>
                Listing details are provided by owners and brokers. While the platform verifies
                listings where possible, you should confirm details directly before entering any
                agreement. Report inaccurate or suspicious listings using the in-app report action.
              </Para>
            </Section>
            <Section title="4. Accounts">
              <Para>
                You may browse as a guest. Creating an account (phone or email) lets you track
                applications, sync favorites, and receive updates. You are responsible for keeping
                your account secure.
              </Para>
            </Section>
          </>
        ) : (
          <>
            <Section title="What we collect">
              <Para>
                When you contact an agent we collect the name, phone number, and (optionally) email
                you provide, plus your message. Signed-in accounts also store your favorites, saved
                searches, and applications so they sync across devices.
              </Para>
            </Section>
            <Section title="Guest data on your device">
              <Para>
                As a guest, your contact details, favorites, and applications are cached on this
                device only. Cached guest data expires after 90 days of inactivity, and you can
                remove it any time via “Clear my saved info” in your account.
              </Para>
            </Section>
            <Section title="How we use it">
              <Para>
                Your details are used to route your enquiry to the responsible SubCity office and to
                provide the features you use (tracking, favorites, notifications). We do not sell your
                personal data.
              </Para>
            </Section>
            <Section title="Your rights">
              <Para>
                Consistent with Ethiopia’s Personal Data Protection Proclamation, you may request
                access to or deletion of your personal data. Contact support to exercise these
                rights.
              </Para>
            </Section>
          </>
        )}

        <Caption className="text-center">Last updated: July 2026</Caption>
      </ScrollView>
    </SafeAreaView>
  );
}
