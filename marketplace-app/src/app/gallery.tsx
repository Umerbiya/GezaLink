import { Building, Building2, House, Lock, Mail, Search, Store, Trees } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { type ChipOption, FilterChips } from '@/components/ui/filter-chips';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { PropertyCard } from '@/components/property-card';
import { sampleProperties } from '@/data/sample-properties';
import { useThemeColors } from '@/theme/use-theme-colors';

const propertyTypes: ChipOption[] = [
  { label: 'House', value: 'House', icon: House },
  { label: 'Apartment', value: 'Apartment', icon: Building2 },
  { label: 'Condo', value: 'Condo', icon: Building },
  { label: 'Land', value: 'Land', icon: Trees },
  { label: 'Commercial', value: 'Commercial', icon: Store },
];

function Section({
  title,
  children,
  bleed = false,
}: {
  title: string;
  children: ReactNode;
  /** When true, children manage their own horizontal padding (e.g. scroll rows). */
  bleed?: boolean;
}) {
  return (
    <View className="mt-7">
      <Caption className="mb-3 px-5 uppercase tracking-widest text-ink-muted">{title}</Caption>
      <View className={bleed ? '' : 'px-5'}>{children}</View>
    </View>
  );
}

export default function ComponentGallery() {
  const colors = useThemeColors();
  const [selectedTypes, setSelectedTypes] = useState<string[]>(['Apartment']);
  const [loading, setLoading] = useState(false);

  const simulateLoad = () => {
    setLoading(true);
    setTimeout(() => setLoading(false), 1600);
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 56 }}>
        {/* Header */}
        <View className="px-5 pb-1 pt-4">
          <Caption className="uppercase tracking-[3px] text-brand-primary">
            Gezalink · Design System
          </Caption>
          <Heading level="h1" className="mt-1">
            Component Gallery
          </Heading>
          <Body muted className="mt-1">
            Phase 2 — atomic UI &amp; property cards
          </Body>
        </View>

        {/* Typography */}
        <Section title="Typography">
          <Heading level="h1">Display Heading</Heading>
          <Heading level="h2" className="mt-2">
            Section Heading
          </Heading>
          <Heading level="h3" className="mt-2">
            Subsection Heading
          </Heading>
          <Body className="mt-3">
            Body text is spacious and highly legible, with a generous line height that keeps long
            descriptions comfortable to scan.
          </Body>
          <Body muted className="mt-1">
            Secondary body text in a muted tone for supporting details.
          </Body>
          <Caption className="mt-2">CAPTION · METADATA &amp; LABELS</Caption>
        </Section>

        {/* Buttons */}
        <Section title="Buttons">
          <View className="gap-3">
            <Button
              label="Primary Action"
              leftIcon={<Search size={17} color={colors.white} strokeWidth={2.4} />}
              onPress={() => { }}
            />
            <Button label="Secondary Action" variant="secondary" onPress={() => { }} />
            <Button label="Ghost Action" variant="ghost" onPress={() => { }} />
            <View className="flex-row gap-3">
              <Button
                label={loading ? 'Loading…' : 'Tap to Load'}
                loading={loading}
                onPress={simulateLoad}
                className="flex-1"
              />
              <Button label="Disabled" disabled className="flex-1" />
            </View>
          </View>
        </Section>

        {/* Input fields */}
        <Section title="Input Fields">
          <View className="gap-4">
            <InputField
              label="Email address"
              keyboardType="email-address"
              autoCapitalize="none"
              leftIcon={<Mail size={18} color={colors.ink.muted} strokeWidth={2} />}
            />
            <InputField
              label="Password"
              secureTextEntry
              leftIcon={<Lock size={18} color={colors.ink.muted} strokeWidth={2} />}
            />
            <InputField label="Full name" error="This field is required" />
          </View>
        </Section>

        {/* Filter chips */}
        <Section title="Filter Chips" bleed>
          <FilterChips options={propertyTypes} value={selectedTypes} onChange={setSelectedTypes} />
        </Section>

        {/* Property cards */}
        <Section title="Property Cards" bleed>
          <View className="gap-5 px-5">
            {sampleProperties.map((property) => (
              <PropertyCard key={property.id} property={property} onPress={() => { }} />
            ))}
          </View>
        </Section>
      </ScrollView>
    </SafeAreaView>
  );
}
