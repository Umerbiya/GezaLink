import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { useTranslation } from '@/providers/locale-provider';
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
  const { t, locale } = useTranslation();
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const showTerms = tab === 'terms';

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        <IconButton
          accessibilityLabel={t('common.goBack')}
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">{showTerms ? t('legal.termsTitle') : t('legal.privacyTitle')}</Heading>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 20 }}>
        <View className="rounded-field bg-brand-tint p-3">
          <Caption className="leading-[17px] text-ink-secondary">{t('legal.reviewBanner')}</Caption>
        </View>

        {/* The legal body below is intentionally English-only: precise legal wording
            risks distortion in machine translation, and this document should get a
            professional review pass regardless of language before wide release. */}
        {locale !== 'en' ? (
          <View className="rounded-field border border-card-border bg-card-bg p-3">
            <Caption className="leading-[17px] text-ink-secondary">{t('legal.languageNote')}</Caption>
          </View>
        ) : null}

        {showTerms ? (
          <>
            <Section title="1. Acceptance of these terms">
              <Para>
                By creating an account or using Gezalink you agree to these Terms & Conditions and
                the linked Privacy Policy. If you do not agree, please do not use the app.
              </Para>
            </Section>
            <Section title="2. Eligibility">
              <Para>
                You must be at least 18 years old and able to form a binding contract under
                Ethiopian law to use Gezalink. The platform is built for the Ethiopian property
                market; users outside Ethiopia may browse but some features (SMS OTP, showings,
                SubCity routing) assume an Ethiopian phone number or address.
              </Para>
            </Section>
            <Section title="3. Your account">
              <Para>
                You sign up with an Ethiopian phone number and password, an email/password, or
                Google Sign-In. You are responsible for keeping your login credentials and device
                secure, and for all activity under your account. Tell us right away if you suspect
                unauthorized access.
              </Para>
            </Section>
            <Section title="4. What Gezalink is — and isn't">
              <Para>
                Gezalink connects tenants with property owners, local brokers, and SubCity offices
                across Ethiopia. We provide the platform, verification workflow, and — for
                high-value listings — a managed call-center handoff. Gezalink is not a party to the
                rental or sale agreement itself, is not a licensed real-estate broker of record, and
                does not guarantee any listing, owner, or broker. Confirm details directly and use
                sound judgment before entering any agreement or making any payment.
              </Para>
            </Section>
            <Section title="5. Managed marketplace & anti-bypass policy">
              <Para>
                Listings priced at or above the platform’s high-value threshold are managed
                end-to-end: contacting the lister is routed through Gezalink’s call center rather
                than a direct number, and each contact request is logged. By requesting contact on
                such a listing you agree not to use the connection Gezalink facilitates to arrange a
                deal off-platform in order to avoid applicable fees or commission. Confirmed
                bypass attempts may result in account suspension, forfeiture of any pending payout or
                boost credit, and — where a signed agreement or invoice is in place — liability for
                the commission that was avoided, in addition to any other remedy available at law.
                Listings below the threshold intentionally show the lister’s direct contact details
                and carry no platform commission; there is nothing to “bypass” in that flow.
              </Para>
            </Section>
            <Section title="6. Listings & accuracy">
              <Para>
                Listing details (price, photos, amenities, availability) are supplied by owners and
                brokers, not verified line-by-line by Gezalink. Always confirm details directly and
                view the property in person or via a scheduled showing before committing to
                anything. Use the in-app “Report” action on any listing that looks inaccurate,
                duplicated, or suspicious — our SubCity and City Admin teams review reports.
              </Para>
            </Section>
            <Section title="7. Appointments & showings">
              <Para>
                Showing requests are scheduled through the app and confirmed by the assigned
                broker, owner, or SubCity representative. Please cancel a showing you can’t make as
                early as possible so the slot can be offered to someone else — repeated no-shows may
                limit your ability to request further showings.
              </Para>
            </Section>
            <Section title="8. Boosted listings & payments">
              <Para>
                Boost purchases are currently settled by manual bank transfer: you select a package,
                transfer the shown amount to the listed bank account, and submit the transfer
                reference for admin verification. Boosts activate only after verification and are
                non-refundable once confirmed active, except where required by law or at Gezalink’s
                discretion in cases of demonstrable error. Submitting a false or duplicate payment
                reference is treated as attempted fraud.
              </Para>
            </Section>
            <Section title="9. Prohibited conduct">
              <Para>
                You agree not to: post fraudulent, discriminatory, or duplicate listings; harass or
                impersonate other users, agents, or staff; scrape, mass-download, or reverse engineer
                the app or its data; circumvent the anti-bypass policy in §5; or otherwise use
                Gezalink for any unlawful purpose. We may remove content or suspend accounts that
                violate this section.
              </Para>
            </Section>
            <Section title="10. Intellectual property">
              <Para>
                The Gezalink app, brand, and platform (excluding listing content you or others
                submit) are owned by Gezalink. You retain ownership of the listing photos, text, and
                other content you submit, and grant Gezalink a license to host, display, and
                distribute it on the platform for as long as your listing is active.
              </Para>
            </Section>
            <Section title="11. Disclaimers & limitation of liability">
              <Para>
                Gezalink is provided “as is.” We do not guarantee uninterrupted availability, the
                accuracy of third-party listing content, or the outcome of any transaction between
                users. To the fullest extent permitted by Ethiopian law, Gezalink is not liable for
                indirect, incidental, or consequential damages arising from your use of the
                platform or any agreement you enter with another user.
              </Para>
            </Section>
            <Section title="12. Suspension & termination">
              <Para>
                We may suspend or terminate access for violations of these terms, suspected fraud,
                or legal requirements. You may stop using the app and request account deletion at
                any time by contacting support.
              </Para>
            </Section>
            <Section title="13. Governing law">
              <Para>
                These terms are governed by the laws of the Federal Democratic Republic of Ethiopia.
                Disputes will first be attempted to be resolved informally through Gezalink support
                before any formal proceeding.
              </Para>
            </Section>
            <Section title="14. Changes to these terms">
              <Para>
                We may update these terms as the platform evolves. Material changes will be
                reflected here with an updated date; continued use after a change means you accept
                the revised terms.
              </Para>
            </Section>
          </>
        ) : (
          <>
            <Section title="1. What we collect">
              <Para>
                Account details: phone number or email, and your name. Profile: an optional profile
                photo you upload. Activity: favorites, saved searches, appointment/showing requests,
                and contact requests to owners, brokers, or the Gezalink call center — including the
                message, phone number, and consent choices you provide. Device: a push-notification
                token (if you allow notifications) and basic device/app info used for crash and
                performance diagnostics.
              </Para>
            </Section>
            <Section title="2. How we use it">
              <Para>
                To operate your account and sync it across devices; to route contact and showing
                requests to the right owner, broker, or SubCity office; to send you appointment
                reminders, saved-search matches, and status updates by push notification, SMS, or
                in-app notice; and to monitor and improve app stability and performance through
                aggregated analytics and crash reporting. We do not sell your personal data.
              </Para>
            </Section>
            <Section title="3. Location & listing coordinates">
              <Para>
                To protect owners and brokers from being located precisely before a genuine inquiry,
                exact listing coordinates are only shown after you’ve engaged with a listing; map
                previews may show a jittered, approximate location beforehand. We do not collect
                your own device location unless a future feature explicitly asks for it.
              </Para>
            </Section>
            <Section title="4. Who we share it with">
              <Para>
                The owner, broker, or SubCity office you contact receives the details you submit for
                that request (name, phone, message) so they can respond. Gezalink uses Supabase for
                authentication, database, and file storage, Google for optional sign-in, Expo for
                push-notification delivery, and standard analytics/crash-reporting tooling — each
                processes data on Gezalink’s behalf under their own security commitments. We do not
                sell or rent your personal data to third parties for marketing.
              </Para>
            </Section>
            <Section title="5. Data retention">
              <Para>
                We keep your account and activity data for as long as your account is active, and
                for a reasonable period afterward to resolve disputes, enforce these terms, and meet
                legal obligations. You can request deletion at any time — see “Your rights” below.
              </Para>
            </Section>
            <Section title="6. Security">
              <Para>
                Your data is transmitted over encrypted connections and stored with row-level access
                controls that scope each user’s data to their own account. No system is perfectly
                secure, but we design access around the principle that a user’s data should only be
                reachable by that user and the specific parties they choose to contact.
              </Para>
            </Section>
            <Section title="7. Children's privacy">
              <Para>
                Gezalink is not directed at children and is not intended for use by anyone under 18.
                We do not knowingly collect data from children.
              </Para>
            </Section>
            <Section title="8. Your rights">
              <Para>
                Consistent with Ethiopia’s Personal Data Protection Proclamation, you may request
                access to, correction of, or deletion of your personal data, and may withdraw
                consent to notifications at any time in Account settings. Contact support to
                exercise these rights.
              </Para>
            </Section>
            <Section title="9. Changes to this policy">
              <Para>
                We may update this policy as the platform evolves. Material changes will be
                reflected here with an updated date.
              </Para>
            </Section>
          </>
        )}

        <Caption className="text-center">{t('legal.lastUpdated')}</Caption>
      </ScrollView>
    </SafeAreaView>
  );
}
