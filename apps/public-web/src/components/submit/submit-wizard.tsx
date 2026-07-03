'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { Loader2, ChevronRight, ChevronLeft, CheckCircle2, ShieldCheck } from 'lucide-react';
import { submitPublicListing } from '@/src/app/[locale]/submit/actions';
import { publicListingSchema, PublicListingPayload, PROPERTY_TYPES } from '@/src/app/[locale]/submit/schema';
import { MediaUpload } from '@/src/components/submit/media-upload';

const STEPS = [
  { id: 1, title: 'Core Details' },
  { id: 2, title: 'Specifics' },
  { id: 3, title: 'Verification' },
];

const PROPERTY_TYPE_LABELS: Record<(typeof PROPERTY_TYPES)[number], string> = {
  house: 'House',
  apartment: 'Apartment',
  condo: 'Condo',
  commercial: 'Commercial',
  land: 'Land',
};

const AMENITIES: { key: keyof PublicListingPayload; label: string }[] = [
  { key: 'isFurnished', label: 'Furnished' },
  { key: 'hasParking', label: 'Parking' },
  { key: 'hasGenerator', label: 'Generator' },
  { key: 'hasWaterTank', label: 'Water Tank' },
  { key: 'hasElevator', label: 'Elevator' },
  { key: 'hasSecurityGuard', label: 'Security Guard' },
  { key: 'hasBalconyTerrace', label: 'Balcony / Terrace' },
];

const inputCls =
  'block w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-slate-900 placeholder:text-slate-400 outline-none transition-all focus:border-indigo-600 focus:ring-4 focus:ring-indigo-600/10';

export function SubmitListingWizard({ subCities }: { subCities: { id: string; name: string }[] }) {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const form = useForm<PublicListingPayload>({
    resolver: zodResolver(publicListingSchema),
    defaultValues: {
      category: 'real_estate',
      title: '',
      description: '',
      price: undefined,
      subCity: '',
      propertyType: 'apartment',
      purpose: 'rent',
      isFurnished: false,
      hasParking: false,
      hasGenerator: false,
      hasWaterTank: false,
      hasElevator: false,
      hasSecurityGuard: false,
      hasBalconyTerrace: false,
      ownerName: '',
      ownerPhone: '',
      mediaUrls: [],
      documentUrls: [],
      kartaId: '',
    },
    mode: 'onChange',
  });

  const { register, watch, handleSubmit, setValue, trigger, formState: { errors } } = form;
  const purpose = watch('purpose');
  const mediaUrls = watch('mediaUrls');
  const documentUrls = watch('documentUrls');

  const handleNext = async () => {
    let fieldsToValidate: (keyof PublicListingPayload)[] = [];
    if (currentStep === 1) {
      fieldsToValidate = ['title', 'description', 'price', 'subCity', 'propertyType', 'purpose'];
    } else if (currentStep === 2) {
      fieldsToValidate = ['bedrooms', 'bathrooms', 'floorCount', 'isFurnished', 'woreda'];
    }
    const isStepValid = await trigger(fieldsToValidate);
    if (isStepValid) setCurrentStep((prev) => prev + 1);
  };

  const handlePrev = () => setCurrentStep((prev) => Math.max(1, prev - 1));

  const onSubmit = async (data: PublicListingPayload) => {
    setIsSubmitting(true);
    setGlobalError(null);
    const result = await submitPublicListing(data);
    if (result.success) {
      router.push(`/submit/success?id=${result.listingId}`);
    } else {
      setIsSubmitting(false);
      setGlobalError(result.message || 'An error occurred during submission.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl">
        {/* Header & progress */}
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">List Your Property</h1>
          <p className="mt-2 text-slate-500">Reach thousands of verified renters and buyers securely.</p>
        </div>

        <div className="mb-8">
          <div className="relative flex items-center justify-between">
            <div className="absolute left-0 top-1/2 -z-10 h-0.5 w-full -translate-y-1/2 bg-slate-200" />
            <div
              className="absolute left-0 top-1/2 -z-10 h-0.5 -translate-y-1/2 bg-indigo-600 transition-all duration-300"
              style={{ width: `${((currentStep - 1) / (STEPS.length - 1)) * 100}%` }}
            />
            {STEPS.map((step) => (
              <div key={step.id} className="flex flex-col items-center">
                <div className={`flex h-9 w-9 items-center justify-center rounded-full border-2 transition-colors duration-300 ${
                  currentStep >= step.id ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-400'
                }`}>
                  {currentStep > step.id ? <CheckCircle2 className="h-5 w-5" /> : <span className="text-sm font-bold">{step.id}</span>}
                </div>
                <span className={`mt-2 text-xs font-semibold ${currentStep >= step.id ? 'text-slate-900' : 'text-slate-400'}`}>
                  {step.title}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Form card */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {globalError && (
            <div className="m-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-700">
              {globalError}
            </div>
          )}

          <div className="p-6 sm:p-8">
            <form onSubmit={handleSubmit(onSubmit)}>
              {/* STEP 1 — CORE */}
              {currentStep === 1 && (
                <div className="space-y-6 duration-300 animate-in fade-in slide-in-from-right-4">
                  <h2 className="text-xl font-bold text-slate-900">Basic Information</h2>

                  <div className="space-y-4">
                    <div>
                      <label className="mb-1.5 block text-sm font-semibold text-slate-700">Listing Title</label>
                      <input {...register('title')} className={inputCls} placeholder="e.g. Modern 2-Bedroom Apartment in Bole" />
                      {errors.title && <p className="mt-1.5 text-xs text-rose-600">{errors.title.message}</p>}
                    </div>

                    <div>
                      <label className="mb-1.5 block text-sm font-semibold text-slate-700">Description</label>
                      <textarea {...register('description')} rows={4} className={inputCls} placeholder="Describe the condition, neighborhood, and features…" />
                      {errors.description && <p className="mt-1.5 text-xs text-rose-600">{errors.description.message}</p>}
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-sm font-semibold text-slate-700">Price (ETB)</label>
                        <input type="number" {...register('price', { valueAsNumber: true })} className={inputCls} placeholder="e.g. 25000" />
                        {errors.price && <p className="mt-1.5 text-xs text-rose-600">{errors.price.message}</p>}
                      </div>
                      <div>
                        <label className="mb-1.5 block text-sm font-semibold text-slate-700">Sub-City</label>
                        <select {...register('subCity')} className={inputCls}>
                          <option value="">Select location</option>
                          {subCities.map((sc) => (
                            <option key={sc.id} value={sc.id}>{sc.name}</option>
                          ))}
                        </select>
                        {errors.subCity && <p className="mt-1.5 text-xs text-rose-600">{errors.subCity.message}</p>}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-sm font-semibold text-slate-700">Property Type</label>
                        <select {...register('propertyType')} className={inputCls}>
                          {PROPERTY_TYPES.map((pt) => (
                            <option key={pt} value={pt}>{PROPERTY_TYPE_LABELS[pt]}</option>
                          ))}
                        </select>
                        {errors.propertyType && <p className="mt-1.5 text-xs text-rose-600">{errors.propertyType.message}</p>}
                      </div>
                      <div>
                        <label className="mb-1.5 block text-sm font-semibold text-slate-700">Purpose</label>
                        <div className="flex rounded-xl bg-slate-100 p-1.5">
                          <button type="button" onClick={() => setValue('purpose', 'rent', { shouldValidate: true })}
                            className={`flex-1 rounded-lg py-2.5 text-sm font-bold transition-all ${purpose === 'rent' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                            For Rent
                          </button>
                          <button type="button" onClick={() => setValue('purpose', 'sale', { shouldValidate: true })}
                            className={`flex-1 rounded-lg py-2.5 text-sm font-bold transition-all ${purpose === 'sale' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                            For Sale
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 2 — SPECIFICS */}
              {currentStep === 2 && (
                <div className="space-y-6 duration-300 animate-in fade-in slide-in-from-right-4">
                  <h2 className="text-xl font-bold text-slate-900">Specific Features</h2>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-sm font-semibold text-slate-700">Bedrooms</label>
                      <input type="number" min={0} {...register('bedrooms', { valueAsNumber: true })} className={inputCls} />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-semibold text-slate-700">Bathrooms</label>
                      <input type="number" min={0} {...register('bathrooms', { valueAsNumber: true })} className={inputCls} />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-semibold text-slate-700">Floor Count</label>
                      <input type="number" min={0} {...register('floorCount', { valueAsNumber: true })} className={inputCls} />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-semibold text-slate-700">Woreda / Neighborhood</label>
                      <input {...register('woreda')} className={inputCls} placeholder="e.g. Woreda 03" />
                    </div>
                  </div>

                  <div>
                    <p className="mb-3 text-sm font-semibold text-slate-700">Amenities &amp; Features</p>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {AMENITIES.map(({ key, label }) => (
                        <label
                          key={key}
                          className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 transition-colors hover:border-indigo-300 hover:bg-white"
                        >
                          <input
                            type="checkbox"
                            {...register(key)}
                            className="h-5 w-5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span className="text-sm font-medium text-slate-800">{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 3 — VERIFICATION & MEDIA */}
              {currentStep === 3 && (
                <div className="space-y-6 duration-300 animate-in fade-in slide-in-from-right-4">
                  <div className="flex items-start gap-3 rounded-xl border border-indigo-100 bg-indigo-50 p-4">
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" />
                    <div>
                      <h3 className="font-semibold text-indigo-900">Ownership Verification</h3>
                      <p className="mt-1 text-sm text-indigo-700/80">
                        KirayLink guarantees zero scams. We require identity and ownership verification before any listing goes public. This data is never shared publicly.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-sm font-semibold text-slate-700">Your Full Name</label>
                      <input {...register('ownerName')} className={inputCls} placeholder="Abebe Kebede" />
                      {errors.ownerName && <p className="mt-1.5 text-xs text-rose-600">{errors.ownerName.message}</p>}
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-semibold text-slate-700">Phone Number</label>
                      <input type="tel" {...register('ownerPhone')} className={inputCls} placeholder="0911223344" />
                      {errors.ownerPhone && <p className="mt-1.5 text-xs text-rose-600">{errors.ownerPhone.message}</p>}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-slate-700">Karta ID Number</label>
                    <input {...register('kartaId')} className={`${inputCls} font-mono`} />
                    {errors.kartaId && <p className="mt-1.5 text-xs text-rose-600">{errors.kartaId.message}</p>}
                  </div>

                  <div className="border-t border-slate-100 pt-6">
                    <MediaUpload
                      label="Proof of Ownership Document (Karta)"
                      acceptsPdf
                      maxFiles={1}
                      uploadedUrls={documentUrls}
                      onUploadSuccess={(path) => setValue('documentUrls', [...documentUrls, path], { shouldValidate: true })}
                      onUploadRemove={(path) => setValue('documentUrls', documentUrls.filter((u: string) => u !== path), { shouldValidate: true })}
                    />
                    {errors.documentUrls && <p className="mt-1.5 text-xs text-rose-600">{errors.documentUrls.message}</p>}
                  </div>

                  <div className="border-t border-slate-100 pt-6">
                    <MediaUpload
                      label="Public Listing Photos"
                      maxFiles={5}
                      uploadedUrls={mediaUrls}
                      onUploadSuccess={(path) => setValue('mediaUrls', [...mediaUrls, path], { shouldValidate: true })}
                      onUploadRemove={(path) => setValue('mediaUrls', mediaUrls.filter((u: string) => u !== path), { shouldValidate: true })}
                    />
                    {errors.mediaUrls && <p className="mt-1.5 text-xs text-rose-600">{errors.mediaUrls.message}</p>}
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="mt-8 flex items-center justify-between border-t border-slate-100 pt-6">
                <button type="button" onClick={handlePrev} disabled={currentStep === 1 || isSubmitting}
                  className="flex items-center rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-0">
                  <ChevronLeft className="mr-1 h-4 w-4" /> Back
                </button>

                {currentStep < STEPS.length ? (
                  <button type="button" onClick={handleNext}
                    className="flex items-center rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-indigo-700">
                    Next Step <ChevronRight className="ml-1 h-4 w-4" />
                  </button>
                ) : (
                  <button type="submit" disabled={isSubmitting}
                    className="flex items-center rounded-xl bg-emerald-600 px-8 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-70">
                    {isSubmitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Submitting…</> : 'Submit for Verification'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
