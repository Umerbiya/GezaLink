'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createBrokerListingDraft, updateBrokerListing, submitBrokerListingForReview } from '@kiraylink/api/public/broker';
import { ChevronRight, ChevronLeft, Loader2, CheckCircle2, Lock, Sparkles, MapPin, Building2, Crown } from 'lucide-react';
import { useTranslations } from 'next-intl';

const STEPS = [
  { id: 1, title: 'Core Details', icon: Building2 },
  { id: 2, title: 'Specifics', icon: Sparkles },
  { id: 3, title: 'Location', icon: MapPin },
  { id: 4, title: 'Visibility Tier', icon: Crown },
];

export function BrokerListingWizard({ userProfile }: { userProfile: any }) {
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
    owner_phone: '',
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
    if (!formData.title || !formData.sub_city_id || !formData.price || !formData.owner_phone || isNaN(Number(formData.price))) return; 

    const timeoutId = setTimeout(async () => {
      setSaveStatus('saving');
      try {
        if (!listingId) {
          const res = await createBrokerListingDraft({
            title: formData.title,
            description: formData.description,
            price: formData.price,
            property_type: formData.property_type,
            purpose: formData.purpose,
            sub_city_id: formData.sub_city_id,
            owner_phone: formData.owner_phone,
          });
          if (res.error) throw new Error(res.error);
          if (res.data?.id) setListingId(res.data.id);
        } else {
          const res = await updateBrokerListing(listingId, {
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
    }, 1500);

    return () => clearTimeout(timeoutId);
  }, [formData, listingId]);

  const handleNext = () => {
    if (currentStep === 1) {
      if (!formData.title || formData.title.length < 10) return setError('Title must be at least 10 characters.');
      if (!formData.owner_phone) return setError('Owner phone number is required.');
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
      const res = await submitBrokerListingForReview(listingId);
      if (res.error) throw new Error(res.error);
      router.push('/broker/listings');
      router.refresh();
    } catch (err: any) {
      setError(err.message || 'Failed to submit listing.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto">
      {/* Header & Progress */}
      <div className="mb-10 text-center">
        <h1 className="text-4xl font-extrabold text-slate-900 tracking-tight mb-3">
          List Your Property
        </h1>
        <p className="text-slate-500 text-lg max-w-xl mx-auto">
          Showcase your property to thousands of verified renters and buyers on KirayLink.
        </p>
      </div>

      <div className="bg-white/70 backdrop-blur-xl rounded-3xl shadow-xl shadow-indigo-100/50 border border-slate-200/60 overflow-hidden">
        {/* Status Bar */}
        <div className="bg-slate-50/50 border-b border-slate-100 px-8 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {STEPS.map((step, index) => {
              const isActive = currentStep === step.id;
              const isPast = currentStep > step.id;
              const StepIcon = step.icon;
              return (
                <div key={step.id} className="flex items-center">
                  <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-semibold transition-all duration-300 ${
                    isActive ? 'bg-indigo-600 text-white shadow-md shadow-indigo-200' :
                    isPast ? 'bg-indigo-50 text-indigo-600' : 'text-slate-400'
                  }`}>
                    <StepIcon size={16} className={isActive || isPast ? '' : 'opacity-50'} />
                    <span className="hidden sm:inline">{step.title}</span>
                  </div>
                  {index < STEPS.length - 1 && (
                    <div className={`w-8 h-px mx-2 ${isPast ? 'bg-indigo-300' : 'bg-slate-200'}`} />
                  )}
                </div>
              );
            })}
          </div>
          
          <div className="text-sm font-medium">
            {saveStatus === 'saving' && <span className="text-indigo-500 flex items-center bg-indigo-50 px-3 py-1 rounded-full"><Loader2 size={14} className="animate-spin mr-2"/> Saving...</span>}
            {saveStatus === 'saved' && <span className="text-emerald-600 flex items-center bg-emerald-50 px-3 py-1 rounded-full"><CheckCircle2 size={14} className="mr-2"/> Draft Saved</span>}
            {saveStatus === 'error' && <span className="text-rose-600 flex items-center bg-rose-50 px-3 py-1 rounded-full">Error saving</span>}
          </div>
        </div>

        <div className="p-8 sm:p-12">
          {error && (
            <div className="mb-8 flex items-center gap-3 rounded-2xl bg-rose-50 border border-rose-100 p-4 text-sm font-medium text-rose-700 animate-in slide-in-from-top-2">
              <div className="bg-rose-100 p-1 rounded-full"><CheckCircle2 className="opacity-0" size={14}/></div>
              {error}
            </div>
          )}

          <div className="min-h-[400px]">
            {currentStep === 1 && (
              <div className="space-y-8 animate-in fade-in slide-in-from-right-4 duration-500">
                <div className="space-y-2">
                  <h2 className="text-2xl font-bold text-slate-900">Let's start with the basics</h2>
                  <p className="text-slate-500">Provide the fundamental details about your property.</p>
                </div>

                <div className="space-y-6">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-2">Catchy Title <span className="text-rose-500">*</span></label>
                    <input type="text" className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.title} onChange={e => updateField('title', e.target.value)} placeholder="e.g. Stunning 2BR Luxury Apartment in Bole" />
                  </div>
                  
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-2">Description</label>
                    <textarea className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" rows={4} value={formData.description} onChange={e => updateField('description', e.target.value)} placeholder="What makes your property special?" />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-2">Owner's Phone Number <span className="text-rose-500">*</span></label>
                      <input type="tel" className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.owner_phone} onChange={e => updateField('owner_phone', e.target.value)} placeholder="+251..." />
                      <p className="text-xs text-slate-500 mt-1">This is required for verification. It will not be shown publicly if you have a Premium tier.</p>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-2">Price (ETB) <span className="text-rose-500">*</span></label>
                      <div className="relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-slate-400">Br</span>
                        <input type="number" className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 pl-12 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.price} onChange={e => updateField('price', e.target.value)} placeholder="0.00" />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-2">Sub-City <span className="text-rose-500">*</span></label>
                      <select className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.sub_city_id} onChange={e => updateField('sub_city_id', e.target.value)}>
                        <option value="">Select Sub-City</option>
                        <option value="bole-uuid">Bole</option>
                        <option value="yeka-uuid">Yeka</option>
                        <option value="kirkos-uuid">Kirkos</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-2">Property Type</label>
                      <select className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.property_type} onChange={e => updateField('property_type', e.target.value)}>
                        <option value="apartment">Apartment</option>
                        <option value="house">House</option>
                        <option value="villa">Villa</option>
                        <option value="commercial">Commercial Space</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-2">Purpose</label>
                      <div className="flex bg-slate-100 p-1.5 rounded-xl">
                        <button type="button" onClick={() => updateField('purpose', 'rent')} className={`flex-1 py-2.5 rounded-lg text-sm font-bold transition-all ${formData.purpose === 'rent' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>For Rent</button>
                        <button type="button" onClick={() => updateField('purpose', 'sale')} className={`flex-1 py-2.5 rounded-lg text-sm font-bold transition-all ${formData.purpose === 'sale' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>For Sale</button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {currentStep === 2 && (
              <div className="space-y-8 animate-in fade-in slide-in-from-right-4 duration-500">
                <div className="space-y-2">
                  <h2 className="text-2xl font-bold text-slate-900">Property specifics</h2>
                  <p className="text-slate-500">Add the finer details to help renters understand your space.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-2">Bedrooms</label>
                    <input type="number" min="0" className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.bedrooms} onChange={e => updateField('bedrooms', parseInt(e.target.value) || 0)} />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-2">Bathrooms</label>
                    <input type="number" min="0" className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.bathrooms} onChange={e => updateField('bathrooms', parseInt(e.target.value) || 0)} />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-2">Floor Count</label>
                    <input type="number" min="0" className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.floor_count} onChange={e => updateField('floor_count', parseInt(e.target.value) || 0)} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-2">Total Area (sqm)</label>
                    <input type="number" className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.area_sqm} onChange={e => updateField('area_sqm', e.target.value)} placeholder="e.g. 120" />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-2">Karta ID Number</label>
                    <input type="text" className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none font-mono transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.karta_id} onChange={e => updateField('karta_id', e.target.value)} placeholder="Optional" />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 p-4 hover:border-indigo-300 transition-colors cursor-pointer bg-slate-50/50">
                  <label className="flex items-center gap-4 cursor-pointer">
                    <input type="checkbox" className="h-6 w-6 rounded-md border-slate-300 text-indigo-600 focus:ring-indigo-600 cursor-pointer" checked={formData.is_furnished} onChange={e => updateField('is_furnished', e.target.checked)} />
                    <div>
                      <p className="font-bold text-slate-900">Fully Furnished</p>
                      <p className="text-sm text-slate-500">Check this if the property comes with all essential furniture.</p>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {currentStep === 3 && (
              <div className="space-y-8 animate-in fade-in slide-in-from-right-4 duration-500">
                <div className="space-y-2">
                  <h2 className="text-2xl font-bold text-slate-900">Pinpoint the location</h2>
                  <p className="text-slate-500">Help prospects find your property easily on the map.</p>
                </div>

                <div className="mb-6">
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Woreda / Neighborhood</label>
                  <input type="text" className="w-full max-w-md rounded-xl border border-slate-300 bg-slate-50/50 p-4 text-slate-900 outline-none transition-all focus:border-indigo-600 focus:bg-white focus:ring-4 focus:ring-indigo-600/10" value={formData.woreda} onChange={e => updateField('woreda', e.target.value)} placeholder="e.g. Woreda 03, near Medhane Alem" />
                </div>

                <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 p-12 text-center relative overflow-hidden group">
                  <div className="absolute inset-0 bg-indigo-50/50 opacity-0 group-hover:opacity-100 transition-opacity" />
                  <MapPin size={48} className="text-indigo-300 mx-auto mb-4" />
                  <h3 className="text-lg font-bold text-slate-700 mb-2">Map Interface placeholder</h3>
                  <p className="text-slate-500 mb-6 max-w-sm mx-auto">In production, a Leaflet map will be rendered here for easy drag-and-drop coordinate selection.</p>
                  
                  <div className="flex justify-center gap-6 relative z-10">
                    <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Latitude</label>
                      <input type="number" step="0.000001" className="w-32 rounded-lg border border-slate-200 bg-slate-50 p-2 text-sm outline-none focus:border-indigo-500" value={formData.lat} onChange={e => updateField('lat', parseFloat(e.target.value) || 0)} />
                    </div>
                    <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Longitude</label>
                      <input type="number" step="0.000001" className="w-32 rounded-lg border border-slate-200 bg-slate-50 p-2 text-sm outline-none focus:border-indigo-500" value={formData.lng} onChange={e => updateField('lng', parseFloat(e.target.value) || 0)} />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {currentStep === 4 && (
              <div className="space-y-8 animate-in fade-in slide-in-from-right-4 duration-500">
                <div className="space-y-2">
                  <h2 className="text-2xl font-bold text-slate-900">Choose your visibility</h2>
                  <p className="text-slate-500">Select how prominently you want your listing displayed.</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Tier 1 Free */}
                  <label className={`cursor-pointer rounded-3xl border-2 p-8 transition-all duration-300 relative overflow-hidden ${formData.listing_tier === 'tier_1_free' ? 'border-indigo-600 bg-indigo-50/30 shadow-lg shadow-indigo-100' : 'border-slate-200 hover:border-indigo-300 bg-white'}`}>
                    {formData.listing_tier === 'tier_1_free' && <div className="absolute top-0 right-0 w-24 h-24 bg-indigo-500/10 rounded-bl-full -z-10" />}
                    <div className="flex justify-between items-start mb-6">
                      <div className="flex items-center gap-3">
                        <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${formData.listing_tier === 'tier_1_free' ? 'border-indigo-600' : 'border-slate-300'}`}>
                          {formData.listing_tier === 'tier_1_free' && <div className="w-3 h-3 bg-indigo-600 rounded-full" />}
                        </div>
                        <span className="font-extrabold text-slate-900 text-xl">Standard</span>
                      </div>
                      <span className="bg-slate-100 text-slate-600 px-3 py-1 rounded-full text-sm font-bold">Free</span>
                    </div>
                    <ul className="text-slate-600 space-y-3 font-medium">
                      <li className="flex items-center gap-2"><CheckCircle2 size={18} className="text-indigo-500" /> Visible to all users</li>
                      <li className="flex items-center gap-2"><CheckCircle2 size={18} className="text-indigo-500" /> Standard placement</li>
                      <li className="flex items-center gap-2"><CheckCircle2 size={18} className="text-indigo-500" /> Basic analytics</li>
                    </ul>
                    <input type="radio" name="tier" value="tier_1_free" className="hidden" checked={formData.listing_tier === 'tier_1_free'} onChange={() => updateField('listing_tier', 'tier_1_free')} />
                  </label>

                  {/* Tier 2 Premium */}
                  <label className={`cursor-pointer rounded-3xl border-2 p-8 transition-all duration-300 relative overflow-hidden ${userProfile.identity_verification_status !== 'verified' ? 'opacity-60 bg-slate-50 border-slate-200 grayscale' : formData.listing_tier === 'tier_2_premium' ? 'border-amber-500 bg-amber-50/50 shadow-lg shadow-amber-100' : 'border-slate-200 hover:border-amber-300 bg-white'}`} title={userProfile.identity_verification_status !== 'verified' ? "Requires identity verification" : "Premium Tier"}>
                    {formData.listing_tier === 'tier_2_premium' && <div className="absolute top-0 right-0 w-32 h-32 bg-amber-500/10 rounded-bl-full -z-10" />}
                    
                    <div className="flex justify-between items-start mb-6">
                      <div className="flex items-center gap-3">
                        <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${userProfile.identity_verification_status !== 'verified' ? 'border-slate-300 bg-slate-100' : formData.listing_tier === 'tier_2_premium' ? 'border-amber-500' : 'border-slate-300'}`}>
                          {formData.listing_tier === 'tier_2_premium' && <div className="w-3 h-3 bg-amber-500 rounded-full" />}
                        </div>
                        <span className="font-extrabold text-amber-900 text-xl flex items-center gap-2">Premium <Crown size={20} className="text-amber-500" /></span>
                      </div>
                      {userProfile.identity_verification_status !== 'verified' && (
                        <div className="bg-slate-200 p-1.5 rounded-lg"><Lock size={16} className="text-slate-500" /></div>
                      )}
                    </div>
                    <ul className="text-slate-600 space-y-3 font-medium">
                      <li className="flex items-center gap-2"><CheckCircle2 size={18} className="text-amber-500" /> Top of search results</li>
                      <li className="flex items-center gap-2"><CheckCircle2 size={18} className="text-amber-500" /> Unlocked contact info</li>
                      <li className="flex items-center gap-2"><CheckCircle2 size={18} className="text-amber-500" /> "Verified" trust badge</li>
                    </ul>
                    <input type="radio" name="tier" value="tier_2_premium" className="hidden" disabled={userProfile.identity_verification_status !== 'verified'} checked={formData.listing_tier === 'tier_2_premium'} onChange={() => updateField('listing_tier', 'tier_2_premium')} />
                  </label>
                </div>
                
                {userProfile.identity_verification_status !== 'verified' && (
                  <div className="flex items-start gap-3 bg-blue-50 p-5 rounded-2xl border border-blue-100 animate-in fade-in">
                    <Lock className="text-blue-500 mt-0.5 shrink-0" size={20} />
                    <div>
                      <p className="text-sm font-bold text-blue-900">Premium requires verification</p>
                      <p className="text-sm text-blue-700 mt-1">To ensure trust on our platform, only verified brokers can use the Premium tier. <a href="/auth/register/identity" className="underline font-bold hover:text-blue-900">Verify your identity here</a>.</p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="mt-12 flex items-center justify-between pt-6 border-t border-slate-100">
            <button type="button" onClick={handlePrev} disabled={currentStep === 1 || isSubmitting} className="flex items-center px-5 py-3 text-sm font-bold text-slate-500 hover:text-slate-900 hover:bg-slate-50 rounded-xl transition-all disabled:opacity-30 disabled:hover:bg-transparent">
              <ChevronLeft size={18} className="mr-1" /> Back
            </button>
            
            {currentStep < STEPS.length ? (
              <button type="button" onClick={handleNext} className="flex items-center rounded-xl bg-slate-900 px-8 py-3.5 text-sm font-bold text-white shadow-xl shadow-slate-900/20 hover:bg-slate-800 hover:-translate-y-0.5 transition-all">
                Continue <ChevronRight size={18} className="ml-1" />
              </button>
            ) : (
              <button type="button" onClick={handleSubmit} disabled={isSubmitting || !listingId} className="flex items-center rounded-xl bg-indigo-600 px-8 py-3.5 text-sm font-bold text-white shadow-xl shadow-indigo-600/30 hover:bg-indigo-500 hover:-translate-y-0.5 transition-all disabled:opacity-50 disabled:hover:transform-none disabled:shadow-none">
                {isSubmitting ? <><Loader2 size={18} className="animate-spin mr-2" /> Submitting...</> : 'Complete & Submit'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
