'use client';

import React, { useState, useTransition, useCallback, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { TiptapEditor } from './TiptapEditor';
import { MediaUploader, type MediaItem } from './MediaUploader';
import {
  createListing, updateListing, publishListing, searchOwnerCandidates,
  BROKER_TIER_BY_SOURCE,
  type CreateListingInput,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { SearchableSelect, type SearchableSelectOption } from '@/components/ui/searchable-select';
import {
  Dialog, DialogContent, DialogHeader,
  DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';
import {
  Loader2, MapPin, Building2, Info, Tag, Send,
  AlertTriangle, Images, CheckCircle2, ArrowLeft,
} from 'lucide-react';

const ListingMapPicker = dynamic(() => import('./ListingMapPicker'), {
  ssr: false,
  loading: () => <div className="h-72 bg-background rounded-lg animate-pulse" />,
});

// ---------------------------------------------------------------------------
// Types & constants
// ---------------------------------------------------------------------------

interface SubCity { id: string; name: string; city: { name: string } }
interface Broker { id: string; tier: string; profile: { full_name: string; phone_number: string } }
interface OwnerCandidate { id: string; full_name: string; phone_number: string }

const PROPERTY_TYPES = ['house', 'apartment', 'condo', 'commercial', 'land'];
const PURPOSES = ['rent', 'sale'];
// value = enum identifier stored in the DB; label = the public-facing wording.
const CONSTRUCTION_STATUSES = [
  { value: 'off_plan', label: 'Off-plan' },
  { value: 'under_construction', label: 'Under Construction' },
  { value: 'ready_to_move', label: 'Ready to Move' },
];

// SubCity Admin Sourced is retired — every listing now traces back to either
// a real broker or the actual property owner, never a staff member typing it
// in (no ghost listings). Order mirrors the broker tier ladder.
const LISTING_SOURCES = [
  { value: 'owner_self_listed', label: 'Owner Self-Listed' },
  { value: 'standard_broker_sourced', label: 'Standard Broker Sourced' },
  { value: 'verified_broker_sourced', label: 'Verified Broker Sourced' },
  { value: 'premium_broker_sourced', label: 'Premium Broker Sourced' },
];

// Numeric columns on PropertyMetadata (Prisma `Int`). The form stores raw input
// strings; these MUST be converted to numbers (or dropped) before hitting the
// server action, or Prisma rejects a string for an Int field and the save fails
// with a generic "unexpected error".
const NUMERIC_INT_FIELDS = ['bedrooms', 'bathrooms', 'floor_count'] as const;

// Shared field styles — taller, full-width inputs for a professional form.
const inputCls =
  'h-11 w-full bg-background border-border text-foreground focus-visible:ring-indigo-500';
const triggerCls = 'h-11 w-full bg-background border-border text-foreground';
const labelCls = 'text-xs font-medium text-muted-foreground';

// ---------------------------------------------------------------------------
// Payload building — coerce controlled string state into the API contract.
// ---------------------------------------------------------------------------

function coerceInt(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

/** Convert the controlled form state into a clean API payload. */
function toPayload(form: Partial<CreateListingInput>): Partial<CreateListingInput> {
  const out: Record<string, unknown> = { ...form };
  for (const f of NUMERIC_INT_FIELDS) {
    out[f] = coerceInt((form as Record<string, unknown>)[f]);
  }
  // Trim optional free-text so blank strings don't overwrite meaningfully.
  if (typeof out.title === 'string') out.title = out.title.trim();
  return out as Partial<CreateListingInput>;
}

// ---------------------------------------------------------------------------
// Layout primitives
// ---------------------------------------------------------------------------

function Section({
  icon: Icon, title, description, children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="w-full bg-card border-border shadow-none">
      <CardHeader className="pb-4">
        <CardTitle className="text-base text-foreground flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/10 border border-indigo-500/20">
            <Icon className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          </span>
          {title}
        </CardTitle>
        {description && (
          <CardDescription className="text-muted-foreground text-xs pl-10">{description}</CardDescription>
        )}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Field({ label, hint, error, className = '', children }: {
  label: string; hint?: string; error?: string; className?: string; children: React.ReactNode;
}) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <label className={labelCls}>{label}</label>
      {children}
      {error
        ? <p className="text-xs text-destructive">{error}</p>
        : hint && <p className="text-xs text-muted-foreground/70">{hint}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function CoreDetails({ form, set, subCities, actorRole, errors }: {
  form: Partial<CreateListingInput>;
  set: (k: keyof CreateListingInput, v: string) => void;
  subCities: SubCity[];
  actorRole: string;
  errors: Record<string, string>;
}) {
  return (
    <div className="space-y-5">
      <Field
        label="Listing Title *"
        error={errors.title}
        hint={`${(form.title ?? '').length}/200 characters (min 10)`}
      >
        <Input value={form.title ?? ''} onChange={e => set('title', e.target.value)}
          placeholder="e.g. Spacious 3BR Apartment in Bole" maxLength={200} className={inputCls} />
      </Field>

      <Field label="Description">
        <TiptapEditor value={form.description ?? ''} onChange={v => set('description', v)} />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Price (ETB) *" error={errors.price}>
          <Input value={form.price ?? ''} onChange={e => set('price', e.target.value)}
            placeholder="e.g. 25000" inputMode="decimal" className={inputCls} />
        </Field>

        <Field label="Purpose *" error={errors.purpose}>
          <Select value={form.purpose ?? ''} onValueChange={(v: string | null) => v && set('purpose', v)}>
            <SelectTrigger className={triggerCls}><SelectValue placeholder="Select..." /></SelectTrigger>
            <SelectContent>
              {PURPOSES.map(p => <SelectItem key={p} value={p} className="capitalize">{p}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Property Type *" error={errors.property_type}>
          <Select value={form.property_type ?? ''} onValueChange={(v: string | null) => v && set('property_type', v)}>
            <SelectTrigger className={triggerCls}><SelectValue placeholder="Select..." /></SelectTrigger>
            <SelectContent>
              {PROPERTY_TYPES.map(t => <SelectItem key={t} value={t} className="capitalize">{t}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>

        <Field
          label="Sub-City *"
          error={errors.sub_city_id}
          hint={actorRole === 'subcity_admin' ? 'Locked to your assigned sub-city.' : undefined}
        >
          <Select
            value={form.sub_city_id ?? ''}
            onValueChange={(v: string | null) => v && set('sub_city_id', v)}
            disabled={actorRole === 'subcity_admin'}
          >
            <SelectTrigger className={triggerCls}>
              <SelectValue placeholder="Select sub-city..." />
            </SelectTrigger>
            <SelectContent>
              {subCities.map(sc => (
                <SelectItem key={sc.id} value={sc.id}>
                  {sc.city.name} → {sc.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
    </div>
  );
}

function AmenityCheckBox({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="flex items-center gap-2.5 cursor-pointer group rounded-lg border border-border bg-muted/20 px-3 py-2.5 hover:border-border transition-colors">
      <input type="checkbox" checked={checked} onChange={onChange}
        className="h-4 w-4 rounded border-border bg-card checked:bg-indigo-500 checked:border-indigo-500 accent-indigo-500" />
      <span className="text-sm text-muted-foreground group-hover:text-foreground transition-colors">{label}</span>
    </label>
  );
}

function PropertyInfo({ form, set, toggle }: {
  form: Partial<CreateListingInput>;
  set: (k: keyof CreateListingInput, v: string) => void;
  toggle: (k: keyof CreateListingInput) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5">
        <Field label="Woreda">
          <Input value={form.woreda ?? ''} onChange={e => set('woreda', e.target.value)}
            placeholder="e.g. Woreda 7" className={inputCls} />
        </Field>
        <Field label="Area (sqm)">
          <Input value={form.area_sqm ?? ''} onChange={e => set('area_sqm', e.target.value)}
            placeholder="e.g. 120.50" inputMode="decimal" className={inputCls} />
        </Field>
        <Field label="Bedrooms">
          <Input type="number" min={0} value={(form.bedrooms as any) ?? ''} onChange={e => set('bedrooms' as any, e.target.value)}
            className={inputCls} />
        </Field>
        <Field label="Bathrooms">
          <Input type="number" min={0} value={(form.bathrooms as any) ?? ''} onChange={e => set('bathrooms' as any, e.target.value)}
            className={inputCls} />
        </Field>
        <Field label="Floor Count">
          <Input type="number" min={0} value={(form.floor_count as any) ?? ''} onChange={e => set('floor_count' as any, e.target.value)}
            className={inputCls} />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Construction Status" hint="Construction / readiness state shown on the listing card.">
          <Select
            value={(form.construction_status as string) ?? ''}
            onValueChange={(v: string | null) => v && set('construction_status' as any, v)}
          >
            <SelectTrigger className={triggerCls}><SelectValue placeholder="Select status..." /></SelectTrigger>
            <SelectContent>
              {CONSTRUCTION_STATUSES.map(s => (
                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Pricing" hint="Let seekers know the asking price is open to offers.">
          <label className="flex h-11 items-center gap-2.5 cursor-pointer group rounded-lg border border-border bg-muted/20 px-3 hover:border-border transition-colors">
            <input type="checkbox" checked={!!form.is_negotiable} onChange={() => toggle('is_negotiable' as any)}
              className="h-4 w-4 rounded border-border bg-card checked:bg-indigo-500 checked:border-indigo-500 accent-indigo-500" />
            <span className="text-sm text-muted-foreground group-hover:text-foreground transition-colors">Price is negotiable</span>
          </label>
        </Field>
      </div>

      <Separator className="bg-muted" />

      <div>
        <p className="text-xs font-medium text-muted-foreground mb-3">Amenities & Features</p>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
          <AmenityCheckBox label="Furnished" checked={!!form.is_furnished} onChange={() => toggle('is_furnished')} />
          <AmenityCheckBox label="Parking" checked={!!form.has_parking} onChange={() => toggle('has_parking')} />
          <AmenityCheckBox label="Generator" checked={!!form.has_generator} onChange={() => toggle('has_generator')} />
          <AmenityCheckBox label="Water Tank" checked={!!form.has_water_tank} onChange={() => toggle('has_water_tank')} />
          <AmenityCheckBox label="Elevator" checked={!!form.has_elevator} onChange={() => toggle('has_elevator')} />
          <AmenityCheckBox label="Security Guard" checked={!!form.has_security_guard} onChange={() => toggle('has_security_guard')} />
          <AmenityCheckBox label="Balcony / Terrace" checked={!!form.has_balcony_terrace} onChange={() => toggle('has_balcony_terrace')} />
        </div>
      </div>
    </div>
  );
}

function LocationSection({ form, set }: {
  form: Partial<CreateListingInput>;
  set: (k: keyof CreateListingInput, v: string) => void;
}) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Latitude">
          <Input value={form.lat ?? ''} onChange={e => set('lat', e.target.value)}
            placeholder="e.g. 9.0054" inputMode="decimal" className={inputCls} />
        </Field>
        <Field label="Longitude">
          <Input value={form.lng ?? ''} onChange={e => set('lng', e.target.value)}
            placeholder="e.g. 38.7636" inputMode="decimal" className={inputCls} />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">
        Enter coordinates manually or click on the interactive map below. OpenStreetMap tiles — no billing.
      </p>
      <ListingMapPicker
        lat={form.lat ? parseFloat(form.lat) : null}
        lng={form.lng ? parseFloat(form.lng) : null}
        onChange={(lat, lng) => {
          set('lat', lat.toString());
          set('lng', lng.toString());
        }}
      />
    </div>
  );
}

function Attribution({ form, set, brokers, actorRole, errors, initialOwner }: {
  form: Partial<CreateListingInput>;
  set: (k: keyof CreateListingInput, v: any) => void;
  brokers: Broker[];
  actorRole: string;
  errors: Record<string, string>;
  initialOwner?: OwnerCandidate;
}) {
  const source = form.listing_source ?? '';
  const requiredTier = BROKER_TIER_BY_SOURCE[source];
  const tierBrokers = requiredTier ? brokers.filter((b) => b.tier === requiredTier) : [];

  // Switching source categories invalidates whichever attribution was picked
  // under the old one — never leave a stale broker/owner id pointing at the
  // wrong category behind.
  const handleSourceChange = (v: string) => {
    set('listing_source', v);
    set('local_broker_id', '');
    set('owner_id', '');
  };

  const ownerOptions: SearchableSelectOption[] = initialOwner
    ? [{ value: initialOwner.id, label: initialOwner.full_name, sublabel: initialOwner.phone_number }]
    : [];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Listing Source *" error={errors.listing_source} hint="This cannot be changed after the listing is created.">
          <Select value={source} onValueChange={(v: string | null) => v && handleSourceChange(v)}>
            <SelectTrigger className={triggerCls}><SelectValue placeholder="Select source..." /></SelectTrigger>
            <SelectContent>
              {LISTING_SOURCES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>

        {requiredTier && actorRole !== 'local_broker' && (
          <Field
            label="Assign Broker *"
            error={errors.local_broker_id}
            hint={tierBrokers.length === 0 ? `No ${requiredTier}-tier brokers available.` : undefined}
          >
            <SearchableSelect
              value={form.local_broker_id || null}
              onChange={(v) => set('local_broker_id', v ?? '')}
              options={tierBrokers.map(b => ({ value: b.id, label: b.profile.full_name, sublabel: b.profile.phone_number }))}
              placeholder="Search brokers by name or phone..."
              searchPlaceholder="Search brokers..."
              emptyText={`No ${requiredTier}-tier brokers match.`}
              disabled={tierBrokers.length === 0}
            />
          </Field>
        )}

        {source === 'owner_self_listed' && (
          <Field
            label="Property Owner *"
            error={errors.owner_id}
            hint="Search by name or phone — the owner must already have an account."
          >
            <SearchableSelect
              value={form.owner_id || null}
              onChange={(v) => set('owner_id', v ?? '')}
              onSearch={async (query) => {
                const res = await searchOwnerCandidates(query);
                return (res.data ?? []).map((p) => ({
                  value: p.id,
                  label: p.full_name,
                  sublabel: p.phone_number,
                }));
              }}
              options={ownerOptions.length > 0 ? ownerOptions : undefined}
              selectedLabel={initialOwner?.full_name}
              placeholder="Search owners by name or phone..."
              searchPlaceholder="Type a name or phone number..."
              emptyText="No matching owner accounts."
            />
          </Field>
        )}
      </div>
    </div>
  );
}

function PhotosSection({ listingId, media, setMedia, onSaveDraft, saving }: {
  listingId?: string;
  media: MediaItem[];
  setMedia: (m: MediaItem[]) => void;
  onSaveDraft: () => void;
  saving: boolean;
}) {
  if (!listingId) {
    return (
      <div className="p-6 border border-dashed border-border rounded-lg bg-muted/20 text-center space-y-3">
        <p className="text-sm text-amber-600 dark:text-amber-400">Save this listing as a draft first to enable photo uploads.</p>
        <Button onClick={onSaveDraft} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
          {saving ? 'Saving…' : 'Save Draft'}
        </Button>
      </div>
    );
  }
  return <MediaUploader listingId={listingId} media={media} onMediaChange={setMedia} />;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

// Field-level required checks for a draft. The initial `createListing` writes
// every non-nullable Listing column, so all of these must be present before a
// draft can be created; once a draft exists, partial updates are safe.
function validateDraft(form: Partial<CreateListingInput>, actorRole: string): Record<string, string> {
  const errors: Record<string, string> = {};
  const title = (form.title ?? '').trim();
  if (title.length < 10) errors.title = 'Title must be at least 10 characters.';

  const priceNum = Number(form.price);
  if (!form.price) errors.price = 'Price is required.';
  else if (Number.isNaN(priceNum) || priceNum <= 0) errors.price = 'Enter a valid price greater than 0.';

  if (!form.purpose) errors.purpose = 'Select a purpose.';
  if (!form.property_type) errors.property_type = 'Select a property type.';
  if (!form.sub_city_id) errors.sub_city_id = 'Select a sub-city.';
  if (!form.listing_source) errors.listing_source = 'Select a listing source.';

  // No ghost listings — every listing links to a real owner or broker.
  if (form.listing_source === 'owner_self_listed' && !form.owner_id) {
    errors.owner_id = 'Search for and select the property owner.';
  } else if (BROKER_TIER_BY_SOURCE[form.listing_source ?? ''] && actorRole !== 'local_broker' && !form.local_broker_id) {
    errors.local_broker_id = 'Select a broker to assign.';
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Main form
// ---------------------------------------------------------------------------

interface ListingFormProps {
  mode: 'create' | 'edit';
  listingId?: string;
  /** Current DB status when editing — decides Save Draft+Publish vs. a single Save Changes. */
  currentStatus?: string;
  initialData?: Partial<CreateListingInput>;
  /** The currently-linked owner profile, for display when editing an owner-listed listing. */
  initialOwner?: OwnerCandidate;
  initialMedia?: MediaItem[];
  subCities: SubCity[];
  brokers: Broker[];
  actorRole: string;
  assignedSubCityId?: string;
}

export function ListingForm({
  mode, listingId, currentStatus, initialData, initialOwner, initialMedia, subCities, brokers, actorRole, assignedSubCityId
}: ListingFormProps) {
  const router = useRouter();
  const [form, setForm] = useState<Partial<CreateListingInput>>(initialData ?? {
    ...(actorRole === 'subcity_admin' && assignedSubCityId ? { sub_city_id: assignedSubCityId } : {}),
  });
  const [media, setMedia] = useState<MediaItem[]>(initialMedia ?? []);
  const [saving, startSave] = useTransition();
  const [submitting, startSubmit] = useTransition();
  const [savedId, setSavedId] = useState<string | undefined>(listingId);
  const [error, setError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [saved, setSaved] = useState(false);
  const [complianceBlock, setComplianceBlock] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  const set = useCallback((k: keyof CreateListingInput, v: string) => {
    setForm(f => ({ ...f, [k]: v }));
  }, []);

  const toggle = useCallback((k: keyof CreateListingInput) => {
    setForm(f => ({ ...f, [k]: !f[k] }));
  }, []);

  const fieldErrors = useMemo(() => validateDraft(form, actorRole), [form, actorRole]);
  const hasRequiredForDraft = Object.keys(fieldErrors).length === 0;
  // Only surface field-level errors after the user has attempted a save.
  const visibleErrors = showErrors ? fieldErrors : {};

  // A listing that's already live (or in the review queue) doesn't go through
  // Save Draft → Publish again — edits just save in place. Only a listing
  // that's never been published (create flow, or an editable draft) uses the
  // two-step flow.
  const isDraftFlow = mode === 'create' || currentStatus === 'draft';

  const handleSaveDraft = useCallback(() => {
    setError(null);
    if (!savedId && !hasRequiredForDraft) {
      setShowErrors(true);
      setError('Please complete the required fields highlighted below before saving a draft.');
      return;
    }
    const payload = toPayload(form);
    startSave(async () => {
      const res = savedId
        ? await updateListing(savedId, payload)
        : await createListing(payload as CreateListingInput);
      if (res.error) {
        setError(res.error.message);
      } else {
        if (!savedId && res.data) setSavedId(res.data.id);
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, savedId, hasRequiredForDraft]);

  const handlePublish = () => {
    if (!savedId) {
      setShowErrors(true);
      setError('Save the listing as a draft before publishing.');
      return;
    }
    setError(null);
    startSubmit(async () => {
      const res = await publishListing(savedId);
      if ((res as any).complianceBlocked) {
        setComplianceBlock(true);
      } else if (res.error) {
        setError(res.error.message);
      } else {
        setSubmitSuccess(true);
        setTimeout(() => router.push(`/dashboard/listings/${savedId}`), 1500);
      }
    });
  };

  // Edits to an already-live listing save in place — no draft/publish step.
  const handleSaveChanges = () => {
    if (!savedId) return;
    setError(null);
    startSubmit(async () => {
      const res = await updateListing(savedId, toPayload(form));
      if (res.error) {
        setError(res.error.message);
      } else {
        setSubmitSuccess(true);
        setTimeout(() => router.push(`/dashboard/listings/${savedId}`), 1200);
      }
    });
  };

  // Auto-save draft every 30 seconds — only for the draft flow, and only once
  // a save can actually succeed (a draft already exists, or all required
  // fields are present). Edits to an already-live listing require an
  // explicit Save Changes so nothing publishes silently in the background.
  useEffect(() => {
    if (!isDraftFlow) return;
    if (!submitting && !submitSuccess && (savedId || hasRequiredForDraft)) {
      const timer = setTimeout(() => {
        handleSaveDraft();
      }, 30000);
      return () => clearTimeout(timer);
    }
  }, [form, submitting, submitSuccess, savedId, hasRequiredForDraft, handleSaveDraft, isDraftFlow]);

  const backHref = mode === 'edit' && listingId ? `/dashboard/listings/${listingId}` : '/dashboard/listings';

  return (
    <div className="w-full space-y-6 px-1 sm:px-2">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-start gap-3">
          <Link href={backHref} className="mt-1 shrink-0">
            <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground -ml-2">
              <ArrowLeft className="h-5 w-5" />
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {mode === 'create' ? 'Create New Listing' : 'Edit Listing'}
            </h1>
            <p className="text-sm text-muted-foreground">
              {isDraftFlow
                ? 'Fill in the details below, then publish — it goes live immediately.'
                : 'Changes save directly to the live listing.'}
            </p>
          </div>
        </div>
        {isDraftFlow && savedId && (
          <span className="shrink-0 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
            Draft ID: <span className="font-mono text-muted-foreground">{savedId.slice(0, 8)}…</span>
            {saved && <span className="ml-2 text-emerald-600 dark:text-emerald-400">✓ Saved</span>}
          </span>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 bg-destructive/10 border border-destructive/20 rounded-md text-sm text-destructive">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Section icon={Building2} title="Core Details" description="The essentials shown to seekers.">
        <CoreDetails form={form} set={set} subCities={subCities} actorRole={actorRole} errors={visibleErrors} />
      </Section>

      <Section icon={Info} title="Property Info" description="Specifications and amenities.">
        <PropertyInfo form={form} set={set} toggle={toggle} />
      </Section>

      <Section icon={MapPin} title="Location" description="Pinpoint the property on the map.">
        <LocationSection form={form} set={set} />
      </Section>

      <Section icon={Tag} title="Attribution" description="Source and ownership of this listing.">
        <Attribution form={form} set={set} brokers={brokers} actorRole={actorRole} errors={visibleErrors} initialOwner={initialOwner} />
      </Section>

      <Section icon={Images} title="Photos" description="Save a draft to unlock uploads, then add photos.">
        <PhotosSection listingId={savedId} media={media} setMedia={setMedia} onSaveDraft={handleSaveDraft} saving={saving} />
      </Section>

      {/* Action footer — sits at the bottom of the form, in normal flow */}
      <Card className="shadow-none">
        <CardContent className="flex flex-col-reverse items-center justify-between gap-3 py-4 sm:flex-row">
          <div className="text-xs text-muted-foreground">
            {saved ? (
              <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" /> Draft saved
              </span>
            ) : submitSuccess ? (
              <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" /> {isDraftFlow ? 'Published' : 'Saved'} — returning to the listing…
              </span>
            ) : isDraftFlow ? (
              <span>Auto-saves every 30s once required fields are set.</span>
            ) : (
              <span>Editing a live listing — nothing publishes again, this just updates it.</span>
            )}
          </div>
          <div className="flex gap-2">
            {isDraftFlow ? (
              <>
                <Button variant="outline" onClick={handleSaveDraft} disabled={saving}>
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  {saving ? 'Saving…' : 'Save Draft'}
                </Button>
                <Button onClick={handlePublish} disabled={submitting || !savedId || submitSuccess}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white">
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {submitSuccess ? 'Published!' : 'Publish Listing'}
                </Button>
              </>
            ) : (
              <>
                <Link href={backHref}>
                  <Button variant="outline">Cancel</Button>
                </Link>
                <Button onClick={handleSaveChanges} disabled={submitting || submitSuccess}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white">
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  {submitSuccess ? 'Saved!' : 'Save Changes'}
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Compliance block modal */}
      <Dialog open={complianceBlock} onOpenChange={setComplianceBlock}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-amber-600 dark:text-amber-400 flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" /> Compliance Flag Active
            </DialogTitle>
            <DialogDescription>
              The assigned broker has an active compliance flag. This listing cannot be published until the flag is resolved by a City Admin or Super Admin.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setComplianceBlock(false)}>
              Understood
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
