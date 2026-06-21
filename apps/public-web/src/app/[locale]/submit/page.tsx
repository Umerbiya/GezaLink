'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { Loader2, ChevronRight, ChevronLeft, CheckCircle2 } from 'lucide-react';
import { submitPublicListing } from '@/src/app/[locale]/submit/actions';
import { publicListingSchema, PublicListingPayload } from '@/src/app/[locale]/submit/schema';
import { MediaUpload } from '@/src/components/submit/media-upload';

const STEPS = [
  { id: 1, title: 'Core Details' },
  { id: 2, title: 'Specifics' },
  { id: 3, title: 'Verification' },
];

export default function SubmitListingWizard() {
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
      ownerName: '',
      ownerPhone: '',
      mediaUrls: [],
      documentUrls: [],
      kartaId: '',
    },
    mode: 'onChange',
  });

  const { register, watch, handleSubmit, setValue, trigger, formState: { errors } } = form;
  const category = watch('category');
  const mediaUrls = watch('mediaUrls');
  const documentUrls = watch('documentUrls');

  const handleNext = async () => {
    let fieldsToValidate: (keyof PublicListingPayload)[] = [];
    
    if (currentStep === 1) {
      fieldsToValidate = ['title', 'description', 'price', 'subCity'];
    } else if (currentStep === 2) {
      fieldsToValidate = ['bedrooms', 'bathrooms', 'floorCount', 'isFurnished', 'woreda'];
    }

    const isStepValid = await trigger(fieldsToValidate);
    if (isStepValid) {
      setCurrentStep(prev => prev + 1);
    }
  };

  const handlePrev = () => {
    setCurrentStep(prev => Math.max(1, prev - 1));
  };

  const onSubmit = async (data: PublicListingPayload) => {
    setIsSubmitting(true);
    setGlobalError(null);

    const result = await submitPublicListing(data);

    if (result.success) {
      router.push(`/submit/success?id=${result.listingId}`);
    } else {
      setIsSubmitting(false);
      setGlobalError(result.message || 'An error occurred during submission.');
      // Re-trigger validation to show field errors if any came from the server
      if (result.errors) {
        // We aren't dynamically setting all field errors from server here for brevity,
        // but global error is shown.
      }
    }
  };

  return (
    <div className="min-h-screen bg-gray-950 px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl">
        {/* Header & Progress */}
        <div className="mb-8">
          <h1 className="text-3xl font-extrabold text-white">List Your Property</h1>
          <p className="mt-2 text-gray-400">Reach thousands of verified renters and buyers securely.</p>
          
          <div className="mt-8">
            <div className="flex items-center justify-between relative">
              <div className="absolute left-0 top-1/2 -z-10 h-0.5 w-full -translate-y-1/2 bg-gray-800"></div>
              <div className="absolute left-0 top-1/2 -z-10 h-0.5 -translate-y-1/2 bg-indigo-500 transition-all duration-300" style={{ width: `${((currentStep - 1) / (STEPS.length - 1)) * 100}%` }}></div>
              
              {STEPS.map((step) => (
                <div key={step.id} className="flex flex-col items-center">
                  <div className={`flex h-8 w-8 items-center justify-center rounded-full border-2 transition-colors duration-300 ${
                    currentStep >= step.id ? 'border-indigo-500 bg-indigo-500 text-white' : 'border-gray-700 bg-gray-900 text-gray-500'
                  }`}>
                    {currentStep > step.id ? <CheckCircle2 className="h-5 w-5" /> : <span className="text-sm font-bold">{step.id}</span>}
                  </div>
                  <span className={`mt-2 text-xs font-medium ${currentStep >= step.id ? 'text-white' : 'text-gray-500'}`}>{step.title}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Form Container */}
        <div className="rounded-2xl border border-white/10 bg-gray-900 shadow-xl overflow-hidden">
          {globalError && (
            <div className="m-6 rounded-lg bg-rose-500/10 border border-rose-500/20 p-4 text-sm text-rose-400">
              {globalError}
            </div>
          )}

          <div className="p-6 sm:p-8">
            <form onSubmit={handleSubmit(onSubmit)}>
              {currentStep === 1 && (
                <div className="space-y-6 animate-in slide-in-from-right-4 fade-in duration-300">
                  <h2 className="text-xl font-bold text-white">Basic Information</h2>
                  
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1.5">Listing Title</label>
                      <input 
                        {...register('title')} 
                        className="block w-full rounded-lg border border-white/10 bg-gray-800 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500" 
                        placeholder="e.g. Modern 2-Bedroom Apartment in Bole"
                      />
                      {errors.title && <p className="mt-1.5 text-xs text-rose-400">{errors.title.message}</p>}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1.5">Description</label>
                      <textarea 
                        {...register('description')} 
                        rows={4}
                        className="block w-full rounded-lg border border-white/10 bg-gray-800 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500" 
                        placeholder="Describe the condition, neighborhood, and features..."
                      />
                      {errors.description && <p className="mt-1.5 text-xs text-rose-400">{errors.description.message}</p>}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-300 mb-1.5">Price (ETB)</label>
                        <input 
                          type="number"
                          {...register('price', { valueAsNumber: true })} 
                          className="block w-full rounded-lg border border-white/10 bg-gray-800 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500" 
                        />
                        {errors.price && <p className="mt-1.5 text-xs text-rose-400">{errors.price.message}</p>}
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-300 mb-1.5">Sub-City</label>
                        <select 
                          {...register('subCity')} 
                          className="block w-full rounded-lg border border-white/10 bg-gray-800 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                        >
                          <option value="">Select Location</option>
                          <option value="bole">Bole</option>
                          <option value="yeka">Yeka</option>
                          <option value="kirkos">Kirkos</option>
                          <option value="lideta">Lideta</option>
                        </select>
                        {errors.subCity && <p className="mt-1.5 text-xs text-rose-400">{errors.subCity.message}</p>}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 2: SPECIFICS */}
              {currentStep === 2 && (
                <div className="space-y-6 animate-in slide-in-from-right-4 fade-in duration-300">
                  <h2 className="text-xl font-bold text-white">Specific Features</h2>
                  
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1.5">Bedrooms</label>
                      <input type="number" {...register('bedrooms', { valueAsNumber: true })} className="block w-full rounded-lg border border-white/10 bg-gray-800 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1.5">Bathrooms</label>
                      <input type="number" {...register('bathrooms', { valueAsNumber: true })} className="block w-full rounded-lg border border-white/10 bg-gray-800 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1.5">Floor Count</label>
                      <input type="number" {...register('floorCount', { valueAsNumber: true })} className="block w-full rounded-lg border border-white/10 bg-gray-800 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500" />
                    </div>
                    <div className="flex items-center mt-8">
                      <input type="checkbox" {...register('isFurnished')} className="h-5 w-5 rounded border-white/10 bg-gray-800 text-indigo-600 focus:ring-indigo-500" id="furnished" />
                      <label htmlFor="furnished" className="ml-2 block text-sm font-medium text-gray-300">Fully Furnished</label>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 3: VERIFICATION & MEDIA */}
              {currentStep === 3 && (
                <div className="space-y-6 animate-in slide-in-from-right-4 fade-in duration-300">
                  <div className="rounded-lg bg-indigo-500/10 border border-indigo-500/20 p-4 mb-6">
                    <h3 className="font-semibold text-indigo-400">Ownership Verification</h3>
                    <p className="text-sm text-indigo-300/80 mt-1">
                      KirayLink guarantees zero scams. We require identity and asset ownership verification before any listing goes public. This data is NEVER shared publicly.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1.5">Your Full Name</label>
                      <input {...register('ownerName')} className="block w-full rounded-lg border border-white/10 bg-gray-800 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500" placeholder="Abebe Kebede" />
                      {errors.ownerName && <p className="mt-1.5 text-xs text-rose-400">{errors.ownerName.message}</p>}
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1.5">Phone Number</label>
                      <input type="tel" {...register('ownerPhone')} className="block w-full rounded-lg border border-white/10 bg-gray-800 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500" placeholder="0911223344" />
                      {errors.ownerPhone && <p className="mt-1.5 text-xs text-rose-400">{errors.ownerPhone.message}</p>}
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-300 mb-1.5">Karta ID Number</label>
                    <input {...register('kartaId')} className="block w-full rounded-lg border border-white/10 bg-gray-800 px-4 py-3 text-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-mono" />
                    {errors.kartaId && <p className="mt-1.5 text-xs text-rose-400">{errors.kartaId.message}</p>}
                  </div>

                  <div className="border-t border-white/10 pt-6">
                    <MediaUpload
                      label="Proof of Ownership Document (Karta)"
                      acceptsPdf={true}
                      maxFiles={1}
                      uploadedUrls={documentUrls}
                      onUploadSuccess={(url) => setValue('documentUrls', [...documentUrls, url], { shouldValidate: true })}
                      onUploadRemove={(url) => setValue('documentUrls', documentUrls.filter((u: string) => u !== url), { shouldValidate: true })}
                    />
                    {errors.documentUrls && <p className="mt-1.5 text-xs text-rose-400">{errors.documentUrls.message}</p>}
                  </div>

                  <div className="border-t border-white/10 pt-6">
                    <MediaUpload
                      label="Public Listing Photos"
                      maxFiles={5}
                      uploadedUrls={mediaUrls}
                      onUploadSuccess={(url) => setValue('mediaUrls', [...mediaUrls, url], { shouldValidate: true })}
                      onUploadRemove={(url) => setValue('mediaUrls', mediaUrls.filter((u: string) => u !== url), { shouldValidate: true })}
                    />
                    {errors.mediaUrls && <p className="mt-1.5 text-xs text-rose-400">{errors.mediaUrls.message}</p>}
                  </div>
                </div>
              )}

              {/* Actions Footer */}
              <div className="mt-8 flex items-center justify-between border-t border-white/10 pt-6">
                <button
                  type="button"
                  onClick={handlePrev}
                  disabled={currentStep === 1 || isSubmitting}
                  className="flex items-center rounded-lg px-4 py-2.5 text-sm font-semibold text-gray-300 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-0"
                >
                  <ChevronLeft className="mr-1 h-4 w-4" /> Back
                </button>
                
                {currentStep < STEPS.length ? (
                  <button
                    type="button"
                    onClick={handleNext}
                    className="flex items-center rounded-lg bg-indigo-600 px-6 py-2.5 text-sm font-bold text-white shadow-md transition-colors hover:bg-indigo-500"
                  >
                    Next Step <ChevronRight className="ml-1 h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="flex items-center rounded-lg bg-emerald-600 px-8 py-2.5 text-sm font-bold text-white shadow-md transition-colors hover:bg-emerald-500 disabled:opacity-70 disabled:cursor-not-allowed"
                  >
                    {isSubmitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Submitting...</> : 'Submit for Verification'}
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
