'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { createOwnerListingDraft, updateOwnerListing, submitOwnerListingForReview } from '@kiraylink/api/public/owner-listings';
import { ChevronRight, ChevronLeft, Loader2, CheckCircle2, Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';

const STEPS = [
  { id: 1, title: 'Core Details' },
  { id: 2, title: 'Property Details' },
  { id: 3, title: 'Location' },
  { id: 4, title: 'Listing Tier' },
];

export function ListingWizard({ userProfile }: { userProfile: any }) {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState(1);
  const [listingId, setListingId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState('');
  
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    price: '',
    property_type: 'apartment',
    purpose: 'rent',
    sub_city_id: '',
    bedrooms: 1,
    bathrooms: 1,
    floor_count: 1,
    area_sqm: '',
    is_furnished: false,
    woreda: '',
    karta_id: '',
    lat: 9.03,
    lng: 38.74,
    listing_tier: 'tier_1_free',
  });

  const updateField = (field: string, value: any) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  // Debounced Auto-save
  useEffect(() => {
    if (!formData.title || !formData.sub_city_id) return; // Need minimum data to create draft

    const timeoutId = setTimeout(async () => {
      setSaveStatus('saving');
      try {
        if (!listingId) {
          // Create draft
          const res = await createOwnerListingDraft({
            title: formData.title,
            description: formData.description,
            price: formData.price,
            property_type: formData.property_type,
            purpose: formData.purpose,
            sub_city_id: formData.sub_city_id,
          });
          if (res.error) throw new Error(res.error);
          if (res.data?.id) setListingId(res.data.id);
        } else {
          // Update draft
          const res = await updateOwnerListing(listingId, {
            title: formData.title,
            description: formData.description,
            price: formData.price,
            property_type: formData.property_type,
            purpose: formData.purpose,
            sub_city_id: formData.sub_city_id,
            listing_tier: formData.listing_tier,
            lat: formData.lat,
            lng: formData.lng,
            property_metadata: {
              bedrooms: formData.bedrooms,
              bathrooms: formData.bathrooms,
              floor_count: formData.floor_count,
              area_sqm: formData.area_sqm || null,
              is_furnished: formData.is_furnished,
              woreda: formData.woreda || null,
              karta_id: formData.karta_id || null,
              has_parking: false,
              has_generator: false,
              has_water_tank: false,
              has_elevator: false,
              has_security_guard: false,
              has_balcony_terrace: false,
            }
          });
          if (res.error) throw new Error(res.error);
        }
        setSaveStatus('saved');
      } catch (err: any) {
        console.error('Autosave failed:', err);
        setSaveStatus('error');
      }
    }, 2000);

    return () => clearTimeout(timeoutId);
  }, [formData, listingId]);

  const handleNext = () => {
    if (currentStep === 1) {
      if (!formData.title || formData.title.length < 10) return setError('Title must be at least 10 characters.');
      if (!formData.price) return setError('Price is required.');
      if (!formData.sub_city_id) return setError('Please select a sub-city.');
    }
    setError('');
    setCurrentStep((p) => Math.min(STEPS.length, p + 1));
  };

  const handlePrev = () => setCurrentStep((p) => Math.max(1, p - 1));

  const handleSubmit = async () => {
    if (!listingId) return setError('Please wait for draft to save.');
    if (!formData.description) return setError('Description is required for submission.');

    if (formData.listing_tier === 'tier_2_premium' && userProfile.identity_verification_status !== 'verified') {
      return setError('Tier 2 Premium requires identity verification approval. Please select Free tier or wait for approval.');
    }

    setIsSubmitting(true);
    try {
      const res = await submitOwnerListingForReview(listingId);
      if (res.error) throw new Error(res.error);
      router.push('/owner/listings');
      router.refresh();
    } catch (err: any) {
      setError(err.message || 'Failed to submit listing.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-slate-900">Create New Listing</h1>
        <div className="text-sm">
          {saveStatus === 'saving' && <span className="text-slate-500 flex items-center"><Loader2 size={14} className="animate-spin mr-1"/> Saving draft...</span>}
          {saveStatus === 'saved' && <span className="text-emerald-600 flex items-center"><CheckCircle2 size={14} className="mr-1"/> Draft saved</span>}
          {saveStatus === 'error' && <span className="text-rose-600">Failed to save draft</span>}
        </div>
      </div>

      <div className="flex items-center justify-between relative">
        <div className="absolute left-0 top-1/2 -z-10 h-0.5 w-full -translate-y-1/2 bg-slate-200"></div>
        <div className="absolute left-0 top-1/2 -z-10 h-0.5 -translate-y-1/2 bg-indigo-600 transition-all duration-300" style={{ width: `${((currentStep - 1) / (STEPS.length - 1)) * 100}%` }}></div>
        {STEPS.map((step) => (
          <div key={step.id} className="flex flex-col items-center">
            <div className={`flex h-8 w-8 items-center justify-center rounded-full border-2 transition-colors duration-300 ${
              currentStep >= step.id ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-400'
            }`}>
              {currentStep > step.id ? <CheckCircle2 className="h-5 w-5" /> : <span className="text-sm font-bold">{step.id}</span>}
            </div>
            <span className={`mt-2 text-xs font-medium ${currentStep >= step.id ? 'text-indigo-900' : 'text-slate-500'}`}>{step.title}</span>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 sm:p-8">
        {error && (
          <div className="mb-6 rounded-lg bg-rose-50 p-4 text-sm text-rose-700">
            {error}
          </div>
        )}

        {currentStep === 1 && (
          <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-300">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Listing Title (Min 10 chars) *</label>
              <input type="text" className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600 focus:border-indigo-600" value={formData.title} onChange={e => updateField('title', e.target.value)} placeholder="E.g. Modern 2 Bedroom Apartment in Bole" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Description</label>
              <textarea className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600 focus:border-indigo-600" rows={4} value={formData.description} onChange={e => updateField('description', e.target.value)} placeholder="Describe your property details..." />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Price (ETB) *</label>
                <input type="number" className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600 focus:border-indigo-600" value={formData.price} onChange={e => updateField('price', e.target.value)} />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Sub-City *</label>
                {/* Temporary hardcoded subcities. Ideally fetched from DB */}
                <select className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600 focus:border-indigo-600" value={formData.sub_city_id} onChange={e => updateField('sub_city_id', e.target.value)}>
                  <option value="">Select Sub-City</option>
                  <option value="bole-uuid">Bole</option>
                  <option value="yeka-uuid">Yeka</option>
                  <option value="kirkos-uuid">Kirkos</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Property Type</label>
                <select className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600 focus:border-indigo-600" value={formData.property_type} onChange={e => updateField('property_type', e.target.value)}>
                  <option value="apartment">Apartment</option>
                  <option value="house">House</option>
                  <option value="villa">Villa</option>
                  <option value="commercial">Commercial</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Purpose</label>
                <select className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600 focus:border-indigo-600" value={formData.purpose} onChange={e => updateField('purpose', e.target.value)}>
                  <option value="rent">Rent</option>
                  <option value="sale">Sale</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {currentStep === 2 && (
          <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-300">
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Bedrooms</label>
                <input type="number" className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600" value={formData.bedrooms} onChange={e => updateField('bedrooms', parseInt(e.target.value) || 0)} />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Bathrooms</label>
                <input type="number" className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600" value={formData.bathrooms} onChange={e => updateField('bathrooms', parseInt(e.target.value) || 0)} />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Floor Count</label>
                <input type="number" className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600" value={formData.floor_count} onChange={e => updateField('floor_count', parseInt(e.target.value) || 0)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Area (sqm)</label>
                <input type="number" className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600" value={formData.area_sqm} onChange={e => updateField('area_sqm', e.target.value)} />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Woreda</label>
                <input type="text" className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600" value={formData.woreda} onChange={e => updateField('woreda', e.target.value)} placeholder="e.g. 03" />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Karta ID Number</label>
              <input type="text" className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:ring-1 focus:ring-indigo-600 font-mono" value={formData.karta_id} onChange={e => updateField('karta_id', e.target.value)} />
            </div>
            <div className="flex items-center">
              <input type="checkbox" id="furnished" className="h-5 w-5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600" checked={formData.is_furnished} onChange={e => updateField('is_furnished', e.target.checked)} />
              <label htmlFor="furnished" className="ml-2 block text-sm font-medium text-slate-700">Fully Furnished</label>
            </div>
          </div>
        )}

        {currentStep === 3 && (
          <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-300">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center">
              <p className="text-slate-500 mb-4">Map picker placeholder (Leaflet map implementation pending integration)</p>
              <div className="flex justify-center gap-4 max-w-sm mx-auto">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Latitude</label>
                  <input type="number" step="0.000001" className="w-full rounded-md border border-slate-300 p-2 text-sm outline-none" value={formData.lat} onChange={e => updateField('lat', parseFloat(e.target.value) || 0)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Longitude</label>
                  <input type="number" step="0.000001" className="w-full rounded-md border border-slate-300 p-2 text-sm outline-none" value={formData.lng} onChange={e => updateField('lng', parseFloat(e.target.value) || 0)} />
                </div>
              </div>
            </div>
          </div>
        )}

        {currentStep === 4 && (
          <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-300">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              
              {/* Tier 1 Free */}
              <label className={`cursor-pointer rounded-2xl border-2 p-6 transition-all ${formData.listing_tier === 'tier_1_free' ? 'border-indigo-600 bg-indigo-50/50' : 'border-slate-200 hover:border-indigo-300'}`}>
                <div className="flex items-center gap-3 mb-2">
                  <input type="radio" name="tier" value="tier_1_free" checked={formData.listing_tier === 'tier_1_free'} onChange={() => updateField('listing_tier', 'tier_1_free')} className="h-5 w-5 text-indigo-600 focus:ring-indigo-600" />
                  <span className="font-bold text-slate-900 text-lg">Tier 1 (Free)</span>
                </div>
                <ul className="text-sm text-slate-500 space-y-2 ml-8">
                  <li>• Visible to all renters</li>
                  <li>• Standard placement</li>
                  <li>• Basic analytics</li>
                </ul>
              </label>

              {/* Tier 2 Premium */}
              <label className={`cursor-pointer rounded-2xl border-2 p-6 transition-all relative ${userProfile.identity_verification_status !== 'verified' ? 'opacity-50 grayscale bg-slate-50 border-slate-200' : formData.listing_tier === 'tier_2_premium' ? 'border-amber-500 bg-amber-50/50' : 'border-slate-200 hover:border-amber-300'}`} title={userProfile.identity_verification_status !== 'verified' ? "Requires identity verification approval" : "Premium Tier"}>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-3">
                    <input type="radio" name="tier" value="tier_2_premium" disabled={userProfile.identity_verification_status !== 'verified'} checked={formData.listing_tier === 'tier_2_premium'} onChange={() => updateField('listing_tier', 'tier_2_premium')} className="h-5 w-5 text-amber-600 focus:ring-amber-600 disabled:opacity-50" />
                    <span className="font-bold text-amber-900 text-lg">Tier 2 (Premium)</span>
                  </div>
                  {userProfile.identity_verification_status !== 'verified' && <Lock size={18} className="text-slate-400" />}
                </div>
                <ul className="text-sm text-slate-600 space-y-2 ml-8">
                  <li>• Top of search results</li>
                  <li>• Unlocked contact info</li>
                  <li>• "Verified" trust badge</li>
                </ul>
              </label>
            </div>
            
            {userProfile.identity_verification_status !== 'verified' && (
              <div className="text-sm text-center text-amber-600 mt-4 bg-amber-50 p-4 rounded-xl border border-amber-200">
                Tier 2 requires identity and ownership verification. <a href="/auth/register/identity" className="font-bold underline">Click here to upload documents</a>.
              </div>
            )}
          </div>
        )}

        <div className="mt-10 flex items-center justify-between border-t border-slate-200 pt-6">
          <button type="button" onClick={handlePrev} disabled={currentStep === 1 || isSubmitting} className="flex items-center px-4 py-2.5 text-sm font-semibold text-slate-500 hover:text-slate-900 disabled:opacity-50">
            <ChevronLeft size={16} className="mr-1" /> Back
          </button>
          
          {currentStep < STEPS.length ? (
            <button type="button" onClick={handleNext} className="flex items-center rounded-xl bg-slate-900 px-6 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-slate-800 transition-colors">
              Continue <ChevronRight size={16} className="ml-1" />
            </button>
          ) : (
            <button type="button" onClick={handleSubmit} disabled={isSubmitting || !listingId} className="flex items-center rounded-xl bg-indigo-600 px-8 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 transition-colors disabled:opacity-50">
              {isSubmitting ? <><Loader2 size={16} className="animate-spin mr-2" /> Submitting...</> : 'Submit for Review'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
