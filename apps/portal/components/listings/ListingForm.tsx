'use client';

import React, { useState, useTransition, useCallback, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { TiptapEditor } from './TiptapEditor';
import { MediaUploader, type MediaItem } from './MediaUploader';
import {
  createListing, updateListing, submitListingForReview,
  type CreateListingInput,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader,
  DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';
import {
  Loader2, MapPin, Building2, Info, Tag, Send,
  AlertTriangle, Images, CheckCircle2,
} from 'lucide-react';

const ListingMapPicker = dynamic(() => import('./ListingMapPicker'), {
  ssr: false,
  loading: () => <div className="h-72 bg-background rounded-lg animate-pulse" />,
});

// ---------------------------------------------------------------------------
// Types & constants
// ---------------------------------------------------------------------------

interface SubCity { id: string; name: string; city: { name: string } }
interface Broker { id: string; profile: { full_name: string } }

const PROPERTY_TYPES = ['house', 'apartment', 'condo', 'commercial', 'land'];
const PURPOSES = ['rent', 'sale'];
// value = enum identifier stored in the DB; label = the public-facing wording.
const CONSTRUCTION_STATUSES = [
  { value: 'off_plan', label: 'Off-plan' },
  { value: 'under_construction', label: 'Under Construction' },
  { value: 'ready_to_move', label: 'Ready to Move' },
];
const FURNISHING_STATUSES = [
  { value: 'unfurnished', label: 'Unfurnished' },
  { value: 'semi_furnished', label: 'Semi-furnished' },
  { value: 'fully_furnished', label: 'Fully Furnished' },
];
const LISTING_SOURCES = [
  { value: 'subcity_admin_sourced', label: 'SubCity Admin Sourced' },
  { value: 'standard_broker_sourced', label: 'Standard Broker Sourced' },
  { value: 'premium_broker_sourced', label: 'Premium Broker Sourced' },
  { value: 'owner_self_listed', label: 'Owner Self-Listed' },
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
            <Icon className="h-4 w-4 text-indigo-400" />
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
        ? <p className="text-xs text-red-400">{error}</p>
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
            <SelectContent className="bg-card border-border text-foreground">
              {PURPOSES.map(p => <SelectItem key={p} value={p} className="focus:bg-muted capitalize">{p}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Property Type *" error={errors.property_type}>
          <Select value={form.property_type ?? ''} onValueChange={(v: string | null) => v && set('property_type', v)}>
            <SelectTrigger className={triggerCls}><SelectValue placeholder="Select..." /></SelectTrigger>
            <SelectContent className="bg-card border-border text-foreground">
              {PROPERTY_TYPES.map(t => <SelectItem key={t} value={t} className="focus:bg-muted capitalize">{t}</SelectItem>)}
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
            <SelectContent className="bg-card border-border text-foreground">
              {subCities.map(sc => (
                <SelectItem key={sc.id} value={sc.id} className="focus:bg-muted">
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

function PropertyInfo({ form, set, toggle }: {
  form: Partial<CreateListingInput>;
  set: (k: keyof CreateListingInput, v: string) => void;
  toggle: (k: keyof CreateListingInput) => void;
}) {
  const CheckBox = ({ label, field }: { label: string; field: keyof CreateListingInput }) => (
    <label className="flex items-center gap-2.5 cursor-pointer group rounded-lg border border-border bg-muted/20 px-3 py-2.5 hover:border-border transition-colors">
      <input type="checkbox" checked={!!form[field]} onChange={() => toggle(field)}
        className="h-4 w-4 rounded border-border bg-card checked:bg-indigo-500 checked:border-indigo-500 accent-indigo-500" />
      <span className="text-sm text-muted-foreground group-hover:text-foreground transition-colors">{label}</span>
    </label>
  );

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
            <SelectContent className="bg-card border-border text-foreground">
              {CONSTRUCTION_STATUSES.map(s => (
                <SelectItem key={s.value} value={s.value} className="focus:bg-muted">{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Furnishing" hint="What is included inside the property.">
          <Select
            value={(form.furnishing_status as string) ?? ''}
            onValueChange={(v: string | null) => v && set('furnishing_status' as any, v)}
          >
            <SelectTrigger className={triggerCls}><SelectValue placeholder="Select furnishing..." /></SelectTrigger>
            <SelectContent className="bg-card border-border text-foreground">
              {FURNISHING_STATUSES.map(s => (
                <SelectItem key={s.value} value={s.value} className="focus:bg-muted">{s.label}</SelectItem>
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
          <CheckBox label="Furnished" field="is_furnished" />
          <CheckBox label="Parking" field="has_parking" />
          <CheckBox label="Generator" field="has_generator" />
          <CheckBox label="Water Tank" field="has_water_tank" />
          <CheckBox label="Elevator" field="has_elevator" />
          <CheckBox label="Security Guard" field="has_security_guard" />
          <CheckBox label="Balcony / Terrace" field="has_balcony_terrace" />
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

function Attribution({ form, set, brokers, actorRole, errors }: {
  form: Partial<CreateListingInput>;
  set: (k: keyof CreateListingInput, v: any) => void;
  brokers: Broker[];
  actorRole: string;
  errors: Record<string, string>;
}) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Listing Source *" error={errors.listing_source} hint="This cannot be changed after the listing is created.">
          <Select value={form.listing_source ?? ''} onValueChange={(v: string | null) => v && set('listing_source', v)}>
            <SelectTrigger className={triggerCls}><SelectValue placeholder="Select source..." /></SelectTrigger>
            <SelectContent className="bg-card border-border text-foreground">
              {LISTING_SOURCES.map(s => <SelectItem key={s.value} value={s.value} className="focus:bg-muted">{s.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>

        {['standard_broker_sourced', 'premium_broker_sourced'].includes(form.listing_source ?? '') && brokers.length > 0 && actorRole !== 'local_broker' && (
          <Field label="Assign Broker">
            <Select value={form.local_broker_id ?? ''} onValueChange={(v: string | null) => v && set('local_broker_id', v)}>
              <SelectTrigger className={triggerCls}><SelectValue placeholder="Select broker..." /></SelectTrigger>
              <SelectContent className="bg-card border-border text-foreground">
                {brokers.map(b => <SelectItem key={b.id} value={b.id} className="focus:bg-muted">{b.profile.full_name}</SelectItem>)}
              </SelectContent>
            </Select>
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
        <p className="text-sm text-amber-400">Save this listing as a draft first to enable photo uploads.</p>
        <Button onClick={onSaveDraft} disabled={saving} className="bg-indigo-600 hover:bg-indigo-700 text-white">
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
function validateDraft(form: Partial<CreateListingInput>): Record<string, string> {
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
  return errors;
}

// ---------------------------------------------------------------------------
// Main form
// ---------------------------------------------------------------------------

interface ListingFormProps {
  mode: 'create' | 'edit';
  listingId?: string;
  initialData?: Partial<CreateListingInput>;
  initialMedia?: MediaItem[];
  subCities: SubCity[];
  brokers: Broker[];
  actorRole: string;
  assignedSubCityId?: string;
}

export function ListingForm({
  mode, listingId, initialData, initialMedia, subCities, brokers, actorRole, assignedSubCityId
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

  const fieldErrors = useMemo(() => validateDraft(form), [form]);
  const hasRequiredForDraft = Object.keys(fieldErrors).length === 0;
  // Only surface field-level errors after the user has attempted a save.
  const visibleErrors = showErrors ? fieldErrors : {};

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

  const handleSubmitForReview = () => {
    if (!savedId) {
      setShowErrors(true);
      setError('Save the listing as a draft before submitting for review.');
      return;
    }
    setError(null);
    startSubmit(async () => {
      const res = await submitListingForReview(savedId);
      if ((res as any).complianceBlocked) {
        setComplianceBlock(true);
      } else if (res.error) {
        setError(res.error.message);
      } else {
        setSubmitSuccess(true);
        setTimeout(() => router.push('/dashboard/listings'), 1500);
      }
    });
  };

  // Auto-save draft every 30 seconds — only once a save can actually succeed
  // (a draft already exists, or all required fields are present).
  useEffect(() => {
    if (!submitting && !submitSuccess && (savedId || hasRequiredForDraft)) {
      const timer = setTimeout(() => {
        handleSaveDraft();
      }, 30000);
      return () => clearTimeout(timer);
    }
  }, [form, submitting, submitSuccess, savedId, hasRequiredForDraft, handleSaveDraft]);

  return (
    <div className="w-full space-y-6 px-1 pb-28 sm:px-2">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {mode === 'create' ? 'Create New Listing' : 'Edit Listing'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {mode === 'create'
              ? 'Fill in all the details below, then submit for review.'
              : 'Update listing details and save.'}
          </p>
        </div>
        {savedId && (
          <span className="shrink-0 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
            Draft ID: <span className="font-mono text-muted-foreground">{savedId.slice(0, 8)}…</span>
            {saved && <span className="ml-2 text-emerald-400">✓ Saved</span>}
          </span>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/20 rounded-md text-sm text-red-400">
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
        <Attribution form={form} set={set} brokers={brokers} actorRole={actorRole} errors={visibleErrors} />
      </Section>

      <Section icon={Images} title="Photos" description="Save a draft to unlock uploads, then add photos.">
        <PhotosSection listingId={savedId} media={media} setMedia={setMedia} onSaveDraft={handleSaveDraft} saving={saving} />
      </Section>

      {/* Sticky action bar */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background/90 backdrop-blur supports-backdrop-filter:bg-background/70">
        <div className="flex w-full items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {saved ? (
              <span className="flex items-center gap-1.5 text-emerald-400">
                <CheckCircle2 className="h-4 w-4" /> Draft saved
              </span>
            ) : (
              <span>{mode === 'create' ? 'Auto-saves every 30s once required fields are set.' : ''}</span>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={handleSaveDraft} disabled={saving}
              className="border-border text-muted-foreground hover:bg-muted">
              {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              {saving ? 'Saving…' : 'Save Draft'}
            </Button>
            <Button onClick={handleSubmitForReview} disabled={submitting || !savedId || submitSuccess}
              className="bg-emerald-600 hover:bg-emerald-700 text-white">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Send className="h-4 w-4 mr-2" />}
              {submitSuccess ? 'Submitted!' : 'Submit for Review'}
            </Button>
          </div>
        </div>
      </div>

      {/* Compliance block modal */}
      <Dialog open={complianceBlock} onOpenChange={setComplianceBlock}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-amber-400 flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" /> Compliance Flag Active
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              The assigned broker has an active compliance flag. This listing cannot be submitted for review until the flag is resolved by a City Admin or Super Admin.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setComplianceBlock(false)} className="bg-muted text-foreground hover:bg-muted-foreground/20">
              Understood
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
