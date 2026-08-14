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
        {/* The legal body below is intentionally English-only: precise legal wording
            risks distortion in machine translation. */}
        {locale !== 'en' ? (
          <View className="rounded-field border border-card-border bg-card-bg p-3">
            <Caption className="leading-[17px] text-ink-secondary">{t('legal.languageNote')}</Caption>
          </View>
        ) : null}

        {showTerms ? (
          <>
            <Section title="1. Acceptance of these terms">
              <Para>
                These Terms & Conditions (“Terms”) constitute a binding agreement between you and
                Gezalink (“Gezalink,” “the Company,” “we,” “us,” or “our”). By creating an account,
                accessing, or otherwise using the Gezalink platform (the “Platform”), you accept and
                agree to be bound by these Terms and by the Gezalink Privacy Policy, which is
                incorporated herein by reference. If you do not agree to these Terms in full, you must
                not access or use the Platform.
              </Para>
            </Section>
            <Section title="2. Eligibility">
              <Para>
                You represent and warrant that you are at least 18 years of age and have the legal
                capacity to enter into a binding contract under the laws of the Federal Democratic
                Republic of Ethiopia. The Platform is designed for the Ethiopian property market.
                Users located outside Ethiopia may browse the Platform, but certain features —
                including SMS one-time-passcode verification, showing scheduling, and SubCity
                routing — require an Ethiopian phone number or address and may be unavailable
                otherwise.
              </Para>
            </Section>
            <Section title="3. Your account">
              <Para>
                You may register using an Ethiopian phone number and password, an email address and
                password, or Google Sign-In. You are solely responsible for maintaining the
                confidentiality of your login credentials and device, and for all activity that
                occurs under your account, whether or not authorized by you. You agree to notify
                Gezalink immediately of any suspected unauthorized use of your account. Gezalink is
                not liable for any loss arising from your failure to safeguard your credentials.
              </Para>
            </Section>
            <Section title="4. What Gezalink is — and isn't">
              <Para>
                Gezalink operates a technology platform that connects prospective tenants and buyers
                with property owners, local brokers, and SubCity offices across Ethiopia, and, for
                qualifying high-value listings, provides a managed call-center handoff. Gezalink is
                an intermediary only: it is not a party to, and assumes no responsibility for, any
                rental, sale, or other agreement formed between users, is not a licensed real-estate
                broker of record, and makes no representation or warranty regarding any listing,
                owner, broker, or counterparty. You are solely responsible for exercising independent
                judgment, verifying all information, and conducting appropriate due diligence before
                entering into any agreement or making any payment in connection with the Platform.
              </Para>
            </Section>
            <Section title="5. Managed marketplace & anti-bypass policy">
              <Para>
                Listings priced at or above the Platform’s high-value threshold are managed
                end-to-end by Gezalink: contact with the lister is routed exclusively through the
                Gezalink call center rather than a direct number, and each contact request is
                logged. By submitting a contact request on such a listing, you agree not to use the
                connection facilitated by Gezalink to negotiate, arrange, or complete a transaction
                off-platform for the purpose of avoiding any applicable fee or commission owed to
                Gezalink. A confirmed attempt to circumvent this policy constitutes a material
                breach of these Terms and may result, at Gezalink’s sole discretion, in immediate
                account suspension or termination, forfeiture of any pending payout or boost credit,
                and — where a signed agreement, invoice, or other evidence of the transaction exists
                — liability for the full commission that was avoided, together with any costs of
                enforcement and any other remedy available to Gezalink at law or in equity. Listings
                priced below the threshold display the lister’s direct contact details and carry no
                platform commission, and this Section 5 does not apply to such listings.
              </Para>
            </Section>
            <Section title="6. Listings & accuracy">
              <Para>
                Listing details, including price, photographs, amenities, and availability, are
                supplied by owners and brokers and are not independently verified line-by-line by
                Gezalink. Gezalink disclaims all liability for inaccurate, outdated, or misleading
                listing content. You are responsible for independently confirming all listing
                details and for viewing the property in person or via a scheduled showing before
                committing to any transaction. Use the in-app “Report” action to flag any listing
                that appears inaccurate, duplicated, or suspicious; Gezalink’s SubCity and City Admin
                teams review such reports and reserve the right to remove or restrict any listing at
                their sole discretion.
              </Para>
            </Section>
            <Section title="7. Appointments & showings">
              <Para>
                Showing requests are scheduled through the Platform and must be confirmed by the
                assigned broker, owner, or SubCity representative. You agree to cancel any showing
                you are unable to attend as early as reasonably possible so that the slot may be
                offered to another user. Gezalink reserves the right to limit or suspend a user’s
                ability to request further showings following repeated failures to attend confirmed
                appointments.
              </Para>
            </Section>
            <Section title="8. Boosted listings & payments">
              <Para>
                Boost purchases are currently settled by manual bank transfer: you select a package,
                transfer the stated amount to the designated bank account, and submit the transfer
                reference for administrative verification. Boosts activate only upon successful
                verification by Gezalink. All boost purchases are final and non-refundable once
                confirmed active, except where a refund is required by applicable law or is granted
                at Gezalink’s sole discretion in the case of demonstrable Gezalink error. Submission
                of a false, altered, or duplicate payment reference constitutes attempted fraud and
                will result in immediate account suspension and may be referred to the appropriate
                authorities.
              </Para>
            </Section>
            <Section title="9. Prohibited conduct">
              <Para>
                You agree not to: post fraudulent, discriminatory, duplicate, or misleading listings;
                harass, threaten, or impersonate any other user, agent, or member of Gezalink staff;
                scrape, mass-download, reverse engineer, or attempt to extract the underlying data or
                source code of the Platform; interfere with or disrupt the integrity or performance
                of the Platform; circumvent the anti-bypass policy set out in Section 5; or use the
                Platform for any unlawful, fraudulent, or unauthorized purpose. Gezalink reserves the
                right, at its sole discretion and without prior notice, to remove any content and to
                suspend or terminate any account that violates this Section.
              </Para>
            </Section>
            <Section title="10. Intellectual property">
              <Para>
                The Gezalink name, logo, application, and underlying platform technology (excluding
                listing content submitted by users) are the exclusive property of Gezalink and are
                protected by applicable intellectual property laws. No right, title, or interest in
                such property is transferred to you by these Terms, and all rights not expressly
                granted are reserved. You retain ownership of the listing photographs, text, and
                other content you submit, and by submitting such content you grant Gezalink a
                worldwide, royalty-free, non-exclusive license to host, reproduce, display, and
                distribute it on and in connection with the Platform for as long as the associated
                listing remains active and for a reasonable period thereafter for archival and
                compliance purposes.
              </Para>
            </Section>
            <Section title="11. Disclaimers & limitation of liability">
              <Para>
                THE PLATFORM IS PROVIDED “AS IS” AND “AS AVAILABLE,” WITHOUT WARRANTY OF ANY KIND,
                EXPRESS OR IMPLIED, INCLUDING WITHOUT LIMITATION ANY WARRANTY OF MERCHANTABILITY,
                FITNESS FOR A PARTICULAR PURPOSE, OR NON-INFRINGEMENT. GEZALINK DOES NOT WARRANT
                UNINTERRUPTED OR ERROR-FREE OPERATION OF THE PLATFORM, THE ACCURACY OF ANY
                THIRD-PARTY LISTING CONTENT, OR THE OUTCOME OF ANY TRANSACTION BETWEEN USERS. TO THE
                FULLEST EXTENT PERMITTED BY APPLICABLE LAW, GEZALINK AND ITS OFFICERS, EMPLOYEES,
                AND AGENTS SHALL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL,
                OR PUNITIVE DAMAGES, OR ANY LOSS OF PROFITS, DATA, OR GOODWILL, ARISING OUT OF OR
                RELATED TO YOUR USE OF THE PLATFORM OR ANY AGREEMENT YOU ENTER INTO WITH ANOTHER
                USER, REGARDLESS OF THE THEORY OF LIABILITY. IN NO EVENT SHALL GEZALINK’S AGGREGATE
                LIABILITY ARISING OUT OF OR RELATED TO THESE TERMS EXCEED THE GREATER OF (A) THE
                AMOUNT OF FEES YOU PAID TO GEZALINK IN THE TWELVE MONTHS PRECEDING THE EVENT GIVING
                RISE TO THE CLAIM, OR (B) ONE THOUSAND ETHIOPIAN BIRR (ETB 1,000).
              </Para>
            </Section>
            <Section title="12. Indemnification">
              <Para>
                You agree to indemnify, defend, and hold harmless Gezalink and its officers,
                employees, and agents from and against any claim, liability, damage, loss, and
                expense, including reasonable legal fees, arising out of or in any way connected with
                your access to or use of the Platform, your violation of these Terms, or your
                violation of any right of a third party, including any owner, broker, or other user.
              </Para>
            </Section>
            <Section title="13. Suspension & termination">
              <Para>
                Gezalink may suspend or terminate your access to the Platform, with or without
                notice, for violation of these Terms, suspected fraud or abuse, or as required by
                law, and shall not be liable to you or any third party for doing so. You may
                discontinue use of the Platform and request deletion of your account at any time by
                contacting support. Sections of these Terms that by their nature should survive
                termination — including Sections 5, 9, 10, 11, 12, and 15 — shall survive.
              </Para>
            </Section>
            <Section title="14. Governing law & dispute resolution">
              <Para>
                These Terms are governed by and construed in accordance with the laws of the Federal
                Democratic Republic of Ethiopia, without regard to its conflict-of-laws principles.
                The parties agree to first attempt in good faith to resolve any dispute informally by
                contacting Gezalink support. If a dispute is not resolved within a reasonable time,
                the courts of Addis Ababa, Ethiopia shall have exclusive jurisdiction to hear and
                determine it, and you consent to the personal jurisdiction of those courts.
              </Para>
            </Section>
            <Section title="15. Force majeure">
              <Para>
                Gezalink shall not be liable for any delay or failure to perform its obligations
                under these Terms resulting from causes beyond its reasonable control, including but
                not limited to acts of God, natural disaster, war, civil unrest, act of government,
                labor dispute, internet or telecommunications failure, or failure of a third-party
                service provider.
              </Para>
            </Section>
            <Section title="16. General provisions">
              <Para>
                These Terms, together with the Privacy Policy, constitute the entire agreement
                between you and Gezalink regarding the Platform and supersede any prior agreement or
                understanding. Gezalink’s failure to enforce any right or provision of these Terms
                shall not constitute a waiver of that right or provision. If any provision of these
                Terms is held invalid or unenforceable, that provision shall be limited or eliminated
                to the minimum extent necessary, and the remaining provisions shall remain in full
                force and effect. You may not assign or transfer these Terms or any rights hereunder
                without Gezalink’s prior written consent; Gezalink may freely assign these Terms in
                connection with a merger, acquisition, or sale of assets.
              </Para>
            </Section>
            <Section title="17. Changes to these terms">
              <Para>
                Gezalink reserves the right to modify these Terms at any time as the Platform
                evolves. Material changes will be reflected on this page with an updated effective
                date. Your continued use of the Platform following the posting of any change
                constitutes your acceptance of the revised Terms.
              </Para>
            </Section>
          </>
        ) : (
          <>
            <Section title="1. Information we collect">
              <Para>
                Account information: your phone number or email address, and your name. Profile
                information: an optional profile photograph you choose to upload. Activity
                information: favorites, saved searches, appointment and showing requests, and contact
                requests you submit to owners, brokers, or the Gezalink call center, including the
                accompanying message, phone number, and any consent choices you provide. Device
                information: a push-notification token (where you have enabled notifications) and
                basic device and application information used for crash reporting and performance
                diagnostics.
              </Para>
            </Section>
            <Section title="2. How we use your information">
              <Para>
                Gezalink uses the information described above to: operate and secure your account and
                synchronize it across your devices; route contact and showing requests to the
                appropriate owner, broker, or SubCity office; deliver appointment reminders,
                saved-search matches, and status updates by push notification, SMS, or in-app notice;
                enforce these Terms, including the anti-bypass policy; and monitor, maintain, and
                improve the stability, security, and performance of the Platform through aggregated
                analytics and crash reporting. Gezalink does not sell your personal data.
              </Para>
            </Section>
            <Section title="3. Location & listing coordinates">
              <Para>
                To protect owners and brokers from being precisely located before a genuine inquiry
                is made, exact listing coordinates are disclosed only after you have engaged with a
                listing; map previews may display a jittered, approximate location beforehand. Gezalink
                does not collect your device’s precise location unless a future feature explicitly
                requests and obtains your consent to do so.
              </Para>
            </Section>
            <Section title="4. How we share your information">
              <Para>
                The owner, broker, or SubCity office you contact receives the information you submit
                with that request (name, phone number, message) so that they may respond to you.
                Gezalink engages Supabase for authentication, database, and file-storage services,
                Google for optional sign-in, Expo for push-notification delivery, and standard
                analytics and crash-reporting providers; each acts as a service provider processing
                data on Gezalink’s behalf and is subject to its own security and confidentiality
                commitments. Gezalink may also disclose information where required by law, to protect
                the rights, property, or safety of Gezalink, its users, or the public, or in
                connection with a merger, acquisition, or sale of assets. Gezalink does not sell or
                rent your personal data to third parties for marketing purposes.
              </Para>
            </Section>
            <Section title="5. Data retention">
              <Para>
                Gezalink retains your account and activity data for as long as your account remains
                active, and for a reasonable period thereafter as necessary to resolve disputes,
                enforce these Terms, and comply with applicable legal obligations. You may request
                deletion of your data at any time as described in “Your rights” below.
              </Para>
            </Section>
            <Section title="6. Data security">
              <Para>
                Gezalink transmits your data over encrypted connections and stores it subject to
                row-level access controls that scope each user’s data to that user’s own account.
                While Gezalink employs commercially reasonable administrative, technical, and physical
                safeguards designed to protect your information, no method of transmission or storage
                is completely secure, and Gezalink cannot guarantee absolute security.
              </Para>
            </Section>
            <Section title="7. Children's privacy">
              <Para>
                The Platform is not directed to, and is not intended for use by, individuals under 18
                years of age. Gezalink does not knowingly collect personal data from children. If
                Gezalink becomes aware that it has inadvertently collected such data, it will take
                reasonable steps to delete it.
              </Para>
            </Section>
            <Section title="8. Your rights">
              <Para>
                Consistent with Ethiopia’s Personal Data Protection Proclamation, you may request
                access to, correction of, or deletion of your personal data, and may withdraw consent
                to notifications at any time through Account settings. To exercise these rights,
                contact Gezalink support, as identified in the About section of the app. Gezalink may
                take reasonable steps to verify your identity before fulfilling any such request.
              </Para>
            </Section>
            <Section title="9. Changes to this policy">
              <Para>
                Gezalink reserves the right to modify this Privacy Policy at any time as the Platform
                evolves. Material changes will be reflected on this page with an updated effective
                date, and your continued use of the Platform following such changes constitutes your
                acceptance of the revised policy.
              </Para>
            </Section>
          </>
        )}

        <Caption className="text-center">{t('legal.lastUpdated')}</Caption>
      </ScrollView>
    </SafeAreaView>
  );
}
