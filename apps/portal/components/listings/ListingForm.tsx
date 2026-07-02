'use client';

import React, { useState, useTransition, useCallback, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { TiptapEditor } from './TiptapEditor';
import { MediaUploader, type MediaItem } from './MediaUploader';
import {
  createListing, updateListing, submitListingForReview,
  type CreateListingInput,
} from '@kiraylink/api';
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
  ChevronRight, ChevronLeft, Loader2, MapPin,
  Building2, Info, Tag, Send, CheckCircle2, AlertTriangle, Images,
} from 'lucide-react';

const ListingMapPicker = dynamic(() => import('./ListingMapPicker'), {
  ssr: false,
  loading: () => <div className="h-64 bg-zinc-900 rounded-lg animate-pulse" />,
});

// ---------------------------------------------------------------------------
// Types & constants
// ---------------------------------------------------------------------------

interface SubCity { id: string; name: string; city: { name: string } }
interface Broker { id: string; profile: { full_name: string } }

// NOTE: Attribution must precede Photos. `listing_source` (collected in the
// Attribution step) is a required, defaultless column on Listing, so a draft
// cannot be persisted — and therefore photo uploads cannot be unlocked —
// until it is set.
const STEPS = [
  { label: 'Core Details', icon: Building2 },
  { label: 'Property Info', icon: Info },
  { label: 'Location', icon: MapPin },
  { label: 'Attribution', icon: Tag },
  { label: 'Photos', icon: Images },
  { label: 'Review', icon: Send },
] as const;

const PROPERTY_TYPES = ['house', 'apartment', 'condo', 'commercial', 'land'];
const PURPOSES = ['rent', 'sale'];
const LISTING_SOURCES = [
  { value: 'subcity_admin_sourced', label: 'SubCity Admin Sourced' },
  { value: 'standard_broker_sourced', label: 'Standard Broker Sourced' },
  { value: 'premium_broker_sourced', label: 'Premium Broker Sourced' },
  { value: 'owner_self_listed', label: 'Owner Self-Listed' },
];

// ---------------------------------------------------------------------------
// Step components
// ---------------------------------------------------------------------------

function Step1({ form, set, subCities, actorRole, assignedSubCityId }: {
  form: Partial<CreateListingInput>;
  set: (k: keyof CreateListingInput, v: string) => void;
  subCities: SubCity[];
  actorRole: string;
  assignedSubCityId?: string;
}) {
  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-zinc-400">Listing Title *</label>
        <Input value={form.title ?? ''} onChange={e => set('title', e.target.value)}
          placeholder="e.g. Spacious 3BR Apartment in Bole" maxLength={200}
          className="bg-zinc-950 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500" />
        <p className="text-xs text-zinc-600">{(form.title ?? '').length}/200 characters (min 10)</p>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-zinc-400">Description</label>
        <TiptapEditor value={form.description ?? ''} onChange={v => set('description', v)} />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1.5 col-span-2 sm:col-span-1">
          <label className="text-xs font-medium text-zinc-400">Price (ETB) *</label>
          <Input value={form.price ?? ''} onChange={e => set('price', e.target.value)}
            placeholder="e.g. 25000" inputMode="decimal"
            className="bg-zinc-950 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500" />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-400">Purpose *</label>
          <Select value={form.purpose ?? ''} onValueChange={(v: string | null) => v && set('purpose', v)}>
            <SelectTrigger className="bg-zinc-950 border-zinc-800 text-zinc-100"><SelectValue placeholder="Select..." /></SelectTrigger>
            <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
              {PURPOSES.map(p => <SelectItem key={p} value={p} className="focus:bg-zinc-800 capitalize">{p}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-400">Property Type *</label>
          <Select value={form.property_type ?? ''} onValueChange={(v: string | null) => v && set('property_type', v)}>
            <SelectTrigger className="bg-zinc-950 border-zinc-800 text-zinc-100"><SelectValue placeholder="Select..." /></SelectTrigger>
            <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
              {PROPERTY_TYPES.map(t => <SelectItem key={t} value={t} className="focus:bg-zinc-800 capitalize">{t}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-400">Sub-City *</label>
          <Select
            value={form.sub_city_id ?? ''}
            onValueChange={(v: string | null) => v && set('sub_city_id', v)}
            disabled={actorRole === 'subcity_admin'}
          >
            <SelectTrigger className="bg-zinc-950 border-zinc-800 text-zinc-100">
              <SelectValue placeholder="Select sub-city..." />
            </SelectTrigger>
            <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
              {subCities.map(sc => (
                <SelectItem key={sc.id} value={sc.id} className="focus:bg-zinc-800">
                  {sc.city.name} → {sc.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {actorRole === 'subcity_admin' && (
            <p className="text-xs text-zinc-600">Locked to your assigned sub-city.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function Step2({ form, set, toggle }: {
  form: Partial<CreateListingInput>;
  set: (k: keyof CreateListingInput, v: string) => void;
  toggle: (k: keyof CreateListingInput) => void;
}) {
  const CheckBox = ({ label, field }: { label: string; field: keyof CreateListingInput }) => (
    <label className="flex items-center gap-2.5 cursor-pointer group">
      <input type="checkbox" checked={!!form[field]} onChange={() => toggle(field)}
        className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 checked:bg-indigo-500 checked:border-indigo-500 accent-indigo-500" />
      <span className="text-sm text-zinc-400 group-hover:text-zinc-200 transition-colors">{label}</span>
    </label>
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-400">Karta ID</label>
          <Input value={form.karta_id ?? ''} onChange={e => set('karta_id', e.target.value)}
            placeholder="e.g. K-12345" className="bg-zinc-950 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500" />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-400">Woreda</label>
          <Input value={form.woreda ?? ''} onChange={e => set('woreda', e.target.value)}
            placeholder="e.g. Woreda 7" className="bg-zinc-950 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500" />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-400">Bedrooms</label>
          <Input type="number" min={0} value={form.bedrooms ?? ''} onChange={e => set('bedrooms' as any, e.target.value)}
            className="bg-zinc-950 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500" />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-400">Bathrooms</label>
          <Input type="number" min={0} value={form.bathrooms ?? ''} onChange={e => set('bathrooms' as any, e.target.value)}
            className="bg-zinc-950 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500" />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-400">Area (sqm)</label>
          <Input value={form.area_sqm ?? ''} onChange={e => set('area_sqm', e.target.value)}
            placeholder="e.g. 120.50" className="bg-zinc-950 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500" />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-400">Floor Count</label>
          <Input type="number" min={0} value={form.floor_count ?? ''} onChange={e => set('floor_count' as any, e.target.value)}
            className="bg-zinc-950 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500" />
        </div>
      </div>

      <Separator className="bg-zinc-800" />

      <div>
        <p className="text-xs font-medium text-zinc-400 mb-3">Amenities & Features</p>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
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

function Step3({ form, set }: {
  form: Partial<CreateListingInput>;
  set: (k: keyof CreateListingInput, v: string) => void;
}) {
  return (
    <div className="space-y-5">
      <div className="p-4 bg-zinc-950/60 border border-zinc-800 rounded-lg">
        <p className="text-sm font-medium text-zinc-300 mb-1">Map Picker</p>
        <p className="text-xs text-zinc-500 mb-4">
          Enter coordinates manually or use the interactive map below. OpenStreetMap tiles — no billing.
        </p>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-400">Latitude</label>
            <Input value={form.lat ?? ''} onChange={e => set('lat', e.target.value)}
              placeholder="e.g. 9.0054" className="bg-zinc-900 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-400">Longitude</label>
            <Input value={form.lng ?? ''} onChange={e => set('lng', e.target.value)}
              placeholder="e.g. 38.7636" className="bg-zinc-900 border-zinc-800 text-zinc-100 focus-visible:ring-indigo-500" />
          </div>
        </div>
      </div>

      {/* Leaflet map — lazy loaded to avoid SSR issues */}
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

function StepPhotos({ listingId, media, setMedia, onSaveDraft, saving }: {
  listingId?: string;
  media: MediaItem[];
  setMedia: (m: MediaItem[]) => void;
  onSaveDraft: () => void;
  saving: boolean;
}) {
  if (!listingId) {
    return (
      <div className="p-6 border border-zinc-800 rounded-lg bg-zinc-900/50 text-center space-y-3">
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

function Step4({ form, set, brokers, actorRole, savedId }: {
  form: Partial<CreateListingInput>, 
  set: (k: keyof CreateListingInput, v: any) => void, 
  brokers: Broker[], 
  actorRole: string,
  savedId?: string
}) {
  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-zinc-400">Listing Source *</label>
        <Select value={form.listing_source ?? ''} onValueChange={(v: string | null) => v && set('listing_source', v)}>
          <SelectTrigger className="bg-zinc-950 border-zinc-800 text-zinc-100"><SelectValue placeholder="Select source..." /></SelectTrigger>
          <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
            {LISTING_SOURCES.map(s => <SelectItem key={s.value} value={s.value} className="focus:bg-zinc-800">{s.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <p className="text-xs text-zinc-600">This cannot be changed after the listing is created.</p>
      </div>

      {['standard_broker_sourced', 'premium_broker_sourced'].includes(form.listing_source ?? '') && brokers.length > 0 && actorRole !== 'local_broker' && (
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-400">Assign Broker</label>
          <Select value={form.local_broker_id ?? ''} onValueChange={(v: string | null) => v && set('local_broker_id', v)}>
            <SelectTrigger className="bg-zinc-950 border-zinc-800 text-zinc-100"><SelectValue placeholder="Select broker..." /></SelectTrigger>
            <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
              {brokers.map(b => <SelectItem key={b.id} value={b.id} className="focus:bg-zinc-800">{b.profile.full_name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}

      {form.listing_source === 'owner_self_listed' && (
        <div className="space-y-1.5 p-4 border border-zinc-800 rounded-lg bg-zinc-900/50">
          <label className="text-xs font-medium text-zinc-400">Ownership Document (Karta / Title Deed) *</label>
          {!savedId ? (
            <p className="text-sm text-amber-400">Please save this listing as a draft first to enable document upload.</p>
          ) : (
            <div>
              <Input type="file" accept=".pdf,image/*" onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const fd = new FormData();
                fd.append('file', file);
                // Dynamically import to avoid circular dep at module level if any
                const { uploadOwnershipDocument } = await import('@kiraylink/api');
                const res = await uploadOwnershipDocument(savedId, fd);
                if ((res.error as any)?.code === 'DUPLICATE_DOCUMENT' || (res.error as any) === 'DUPLICATE_DOCUMENT') {
                  alert(`Warning: This document was already used for listing: "${(res as any).duplicateListingTitle}". Please review.`);
                } else if (res.error) {
                  alert('Upload failed: ' + res.error);
                } else {
                  alert('Ownership document uploaded successfully. Status: Pending.');
                  set('ownership_document_url', res.data?.document_url); // Keep reference in local state to pass validation
                }
              }} className="bg-zinc-950 border-zinc-800 text-zinc-100" />
              {form.ownership_document_url && <p className="text-xs text-emerald-400 mt-2">Document uploaded.</p>}
            </div>
          )}
        </div>
      )}

      {form.listing_source === 'premium_broker_sourced' && (
        <div className="p-4 border border-amber-500/20 bg-amber-500/5 rounded-lg">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-medium text-amber-400">Premium Tier — Ownership Verification Required</p>
              <p className="text-xs text-zinc-400 mt-1">
                This listing will be assigned to <strong>Tier 2 Premium</strong>. It will require ownership verification before activation.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Step5({ form }: { form: Partial<CreateListingInput> }) {
  return (
    <div className="space-y-4">
      <div className="p-4 border border-zinc-800 bg-zinc-950 rounded-lg">
        <h3 className="text-lg font-bold text-zinc-100">{form.title || 'Untitled Listing'}</h3>
        <p className="text-sm text-zinc-400 mb-2 capitalize">{form.property_type} for {form.purpose}</p>
        <p className="text-xl font-bold text-emerald-400">{form.price ? `${form.price} ETB` : 'Price not set'}</p>
      </div>
      <div className="p-4 border border-zinc-800 bg-zinc-950 rounded-lg">
        <h4 className="text-sm font-medium text-zinc-300 mb-2">Metadata Summary</h4>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm text-zinc-400">
          <div><span className="block text-xs text-zinc-500">Bedrooms</span>{form.bedrooms ?? 0}</div>
          <div><span className="block text-xs text-zinc-500">Bathrooms</span>{form.bathrooms ?? 0}</div>
          <div><span className="block text-xs text-zinc-500">Area</span>{form.area_sqm ?? 'N/A'} sqm</div>
          <div><span className="block text-xs text-zinc-500">Source</span><span className="capitalize">{form.listing_source?.replace(/_/g, ' ') || 'Not set'}</span></div>
        </div>
      </div>
      <p className="text-xs text-zinc-500 text-center mt-4">Review these details. Once submitted for review, certain fields may become locked.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Wizard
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
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<Partial<CreateListingInput>>(initialData ?? {

    ...(actorRole === 'subcity_admin' && assignedSubCityId ? { sub_city_id: assignedSubCityId } : {}),
  });
  const [media, setMedia] = useState<MediaItem[]>(initialMedia ?? []);
  const [saving, startSave] = useTransition();
  const [submitting, startSubmit] = useTransition();
  const [savedId, setSavedId] = useState<string | undefined>(listingId);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [complianceBlock, setComplianceBlock] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  const set = useCallback((k: keyof CreateListingInput, v: string) => {
    setForm(f => ({ ...f, [k]: v }));
  }, []);

  const toggle = useCallback((k: keyof CreateListingInput) => {
    setForm(f => ({ ...f, [k]: !f[k] }));
  }, []);

  // Step validation
  const canProceed = () => {
    if (step === 0) {
      return (form.title?.length ?? 0) >= 10 && form.price && form.property_type && form.purpose && form.sub_city_id;
    }
    // Attribution step (index 3) — listing_source is required before it can be persisted
    if (step === 3) return !!form.listing_source;
    return true;
  };

  // The initial `createListing` writes every non-nullable Listing column
  // (title, price, property_type, purpose, sub_city_id, listing_source). A draft
  // cannot be created until all of them exist — otherwise Prisma throws and the
  // save surfaces as a generic "unexpected error". Once a draft exists, partial
  // `updateListing` calls are safe.
  const priceNum = Number(form.price);
  const hasRequiredForDraft =
    (form.title?.length ?? 0) >= 10 &&
    !!form.price && !Number.isNaN(priceNum) && priceNum > 0 &&
    !!form.property_type && !!form.purpose && !!form.sub_city_id && !!form.listing_source;

  const handleSaveDraft = () => {
    setError(null);
    if (!savedId && !hasRequiredForDraft) {
      setError('Complete the Core Details and Attribution steps before saving a draft.');
      return;
    }
    startSave(async () => {
      const res = savedId
        ? await updateListing(savedId, form as any)
        : await createListing(form as CreateListingInput);
      if (res.error) {
        setError(res.error.message);
      } else {
        if (!savedId && res.data) setSavedId(res.data.id);
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      }
    });
  };

  const handleSubmitForReview = () => {
    if (!savedId) {
      setError('Please save as draft first.');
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
  // (a draft already exists, or all required fields are present). This prevents
  // the autosave from calling createListing with a missing listing_source.
  useEffect(() => {
    if (step > 0 && !submitting && !submitSuccess && (savedId || hasRequiredForDraft)) {
      const timer = setTimeout(() => {
        handleSaveDraft();
      }, 30000);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, step, submitting, submitSuccess, savedId, hasRequiredForDraft]);

  const stepContent = [
    <Step1 key="s1" form={form} set={set} subCities={subCities} actorRole={actorRole} assignedSubCityId={assignedSubCityId} />,
    <Step2 key="s2" form={form} set={set} toggle={toggle} />,
    <Step3 key="s3" form={form} set={set} />,
    <Step4 key="s4" form={form} set={set} brokers={brokers} actorRole={actorRole} savedId={savedId} />,
    <StepPhotos key="s-photos" listingId={savedId} media={media} setMedia={setMedia} onSaveDraft={handleSaveDraft} saving={saving} />,
    <Step5 key="s5" form={form} />,
  ];

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
            {mode === 'create' ? 'Create New Listing' : 'Edit Listing'}
          </h1>
          <p className="text-sm text-zinc-400">
            {mode === 'create' ? `Complete all ${STEPS.length} steps then submit for review.` : 'Update listing details and save.'}
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1 text-xs font-semibold text-zinc-400">
          Step {step + 1} of {STEPS.length}
        </span>
      </div>

      {/* Step indicator — numbered circles connected by a progress line */}
      <div className="flex items-center">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const isActive = i === step;
          const isDone = i < step;
          const reachable = i <= step;
          return (
            <React.Fragment key={s.label}>
              <button
                type="button"
                onClick={() => reachable && setStep(i)}
                disabled={!reachable}
                aria-current={isActive ? 'step' : undefined}
                className={`group flex flex-col items-center gap-1.5 ${reachable ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-full border-2 text-xs font-bold transition-colors ${
                    isActive
                      ? 'border-indigo-500 bg-indigo-500 text-white shadow-lg shadow-indigo-500/20'
                      : isDone
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-400 group-hover:bg-emerald-500/25'
                      : 'border-zinc-700 bg-zinc-900 text-zinc-600'
                  }`}
                >
                  {isDone ? <CheckCircle2 className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                </span>
                <span
                  className={`hidden text-[11px] font-medium sm:block ${
                    isActive ? 'text-indigo-400' : isDone ? 'text-zinc-300' : 'text-zinc-600'
                  }`}
                >
                  {s.label}
                </span>
              </button>
              {i < STEPS.length - 1 && (
                <div className={`mx-1 mb-5 h-0.5 flex-1 rounded-full transition-colors sm:mx-2 ${i < step ? 'bg-emerald-500/50' : 'bg-zinc-800'}`} />
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Form card */}
      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardHeader className="pb-4">
          <CardTitle className="text-base text-zinc-100 flex items-center gap-2">
            {React.createElement(STEPS[step].icon, { className: 'h-4 w-4 text-indigo-400' })}
            Step {step + 1} — {STEPS[step].label}
          </CardTitle>
          {savedId && (
            <CardDescription className="text-zinc-500 text-xs">
              Draft ID: <span className="font-mono">{savedId.slice(0, 8)}…</span>
              {saved && <span className="ml-2 text-emerald-400">✓ Saved</span>}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent>
          {stepContent[step]}
          {error && (
            <div className="mt-4 p-3 bg-red-500/10 border border-red-500/20 rounded-md text-sm text-red-400">
              {error}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Nav + Actions */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-2">
          {step > 0 && (
            <Button variant="ghost" onClick={() => setStep(s => s - 1)} className="text-zinc-400">
              <ChevronLeft className="h-4 w-4 mr-1" /> Back
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handleSaveDraft} disabled={saving}
            className="border-zinc-700 text-zinc-300 hover:bg-zinc-800">
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            {saving ? 'Saving…' : 'Save Draft'}
          </Button>

          {step < STEPS.length - 1 ? (
            <Button onClick={() => setStep(s => s + 1)} disabled={!canProceed()}
              className="bg-indigo-600 hover:bg-indigo-700 text-white">
              Next <ChevronRight className="h-4 w-4 ml-1" />
            </Button>
          ) : (
            <Button onClick={handleSubmitForReview} disabled={submitting || !savedId || submitSuccess}
              className="bg-emerald-600 hover:bg-emerald-700 text-white">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Send className="h-4 w-4 mr-2" />}
              {submitSuccess ? 'Submitted!' : 'Submit for Review'}
            </Button>
          )}
        </div>
      </div>

      {/* Compliance block modal */}
      <Dialog open={complianceBlock} onOpenChange={setComplianceBlock}>
        <DialogContent className="bg-zinc-950 border-zinc-800 text-zinc-100">
          <DialogHeader>
            <DialogTitle className="text-amber-400 flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" /> Compliance Flag Active
            </DialogTitle>
            <DialogDescription className="text-zinc-400">
              The assigned broker has an active compliance flag. This listing cannot be submitted for review until the flag is resolved by a City Admin or Super Admin.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setComplianceBlock(false)} className="bg-zinc-800 text-zinc-200 hover:bg-zinc-700">
              Understood
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
