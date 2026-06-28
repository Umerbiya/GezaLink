'use client';

import { useState } from 'react';
import { updateBrokerListing } from '@kiraylink/api/public/broker';
import { useRouter } from 'next/navigation';
import { Loader2, Save } from 'lucide-react';

export function BrokerListingEditor({ listing }: { listing: any }) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const isDraft = listing.status === 'draft';
  const isActive = listing.status === 'active';
  const isClosed = listing.status === 'closed';

  const [formData, setFormData] = useState({
    title: listing.title,
    description: listing.description || '',
    price: listing.price?.toString() || '0',
    property_type: listing.property_type,
    purpose: listing.purpose,
    sub_city_id: listing.sub_city_id,
    bedrooms: listing.property_metadata?.bedrooms || 0,
    bathrooms: listing.property_metadata?.bathrooms || 0,
    floor_count: listing.property_metadata?.floor_count || 0,
    area_sqm: listing.property_metadata?.area_sqm || '',
    woreda: listing.property_metadata?.woreda || '',
    karta_id: listing.property_metadata?.karta_id || '',
    is_furnished: listing.property_metadata?.is_furnished || false,
    lat: listing.lat || 0,
    lng: listing.lng || 0,
  });

  const updateField = (field: string, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleSave = async () => {
    setIsSaving(true);
    setError('');
    setSuccessMsg('');

    try {
      const res = await updateBrokerListing(listing.id, {
        title: isDraft ? formData.title : undefined,
        description: formData.description,
        price: formData.price,
        property_type: isDraft ? formData.property_type : undefined,
        purpose: isDraft ? formData.purpose : undefined,
        sub_city_id: isDraft ? formData.sub_city_id : undefined,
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
          has_parking: listing.property_metadata?.has_parking || false,
          has_generator: listing.property_metadata?.has_generator || false,
          has_water_tank: listing.property_metadata?.has_water_tank || false,
          has_elevator: listing.property_metadata?.has_elevator || false,
          has_security_guard: listing.property_metadata?.has_security_guard || false,
          has_balcony_terrace: listing.property_metadata?.has_balcony_terrace || false,
        }
      });

      if (res.error) throw new Error(res.error);
      setSuccessMsg('Changes saved successfully.');
      router.refresh();
    } catch (err: any) {
      setError(err.message || 'Failed to save changes.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Edit Listing</h1>
          <p className="text-sm text-slate-500">
            Status: <span className="font-semibold uppercase">{listing.status.replace('_', ' ')}</span>
          </p>
        </div>
        <div className="flex items-center gap-3">
          <a
            href={`/broker/listings/${listing.id}/verify`}
            className="flex items-center gap-2 rounded-xl bg-slate-100 px-6 py-2.5 text-sm font-bold text-slate-700 shadow-sm hover:bg-slate-200 transition-colors"
          >
            Verify Ownership
          </a>
          <a
            href={`/broker/listings/${listing.id}/media`}
            className="flex items-center gap-2 rounded-xl bg-slate-100 px-6 py-2.5 text-sm font-bold text-slate-700 shadow-sm hover:bg-slate-200 transition-colors"
          >
            Manage Photos
          </a>
          {!isClosed && (
            <button
              onClick={handleSave}
              disabled={isSaving}
              className="flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 transition-colors disabled:opacity-50"
            >
              {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              Save Changes
            </button>
          )}
        </div>
      </div>

      {isClosed && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-4 text-sm text-amber-800">
          This listing is closed and cannot be edited.
        </div>
      )}

      {error && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-4 text-sm text-rose-700">
          {error}
        </div>
      )}

      {successMsg && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-700">
          {successMsg}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-6 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
          <h2 className="font-bold text-slate-900 border-b border-slate-100 pb-2">Core Details</h2>
          
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Title</label>
            <input 
              type="text" 
              disabled={!isDraft || isClosed}
              className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-indigo-600 disabled:bg-slate-50 disabled:text-slate-500" 
              value={formData.title} 
              onChange={e => updateField('title', e.target.value)} 
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Price (ETB)</label>
            <input 
              type="number" 
              disabled={isClosed}
              className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-indigo-600 disabled:bg-slate-50 disabled:text-slate-500" 
              value={formData.price} 
              onChange={e => updateField('price', e.target.value)} 
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Description</label>
            <textarea 
              rows={5}
              disabled={isClosed}
              className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-indigo-600 disabled:bg-slate-50 disabled:text-slate-500" 
              value={formData.description} 
              onChange={e => updateField('description', e.target.value)} 
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Property Type</label>
              <select 
                disabled={!isDraft || isClosed}
                className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-indigo-600 disabled:bg-slate-50 disabled:text-slate-500" 
                value={formData.property_type} 
                onChange={e => updateField('property_type', e.target.value)}
              >
                <option value="apartment">Apartment</option>
                <option value="house">House</option>
                <option value="villa">Villa</option>
                <option value="commercial">Commercial</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Purpose</label>
              <select 
                disabled={!isDraft || isClosed}
                className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-indigo-600 disabled:bg-slate-50 disabled:text-slate-500" 
                value={formData.purpose} 
                onChange={e => updateField('purpose', e.target.value)}
              >
                <option value="rent">Rent</option>
                <option value="sale">Sale</option>
              </select>
            </div>
          </div>
        </div>

        <div className="space-y-6 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
          <h2 className="font-bold text-slate-900 border-b border-slate-100 pb-2">Property Specifics</h2>
          
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Bedrooms</label>
              <input type="number" disabled={isClosed} className="w-full rounded-lg border border-slate-300 p-3 disabled:bg-slate-50 outline-none focus:border-indigo-600" value={formData.bedrooms} onChange={e => updateField('bedrooms', parseInt(e.target.value) || 0)} />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Bathrooms</label>
              <input type="number" disabled={isClosed} className="w-full rounded-lg border border-slate-300 p-3 disabled:bg-slate-50 outline-none focus:border-indigo-600" value={formData.bathrooms} onChange={e => updateField('bathrooms', parseInt(e.target.value) || 0)} />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Floor Count</label>
              <input type="number" disabled={isClosed} className="w-full rounded-lg border border-slate-300 p-3 disabled:bg-slate-50 outline-none focus:border-indigo-600" value={formData.floor_count} onChange={e => updateField('floor_count', parseInt(e.target.value) || 0)} />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Area (sqm)</label>
              <input type="number" disabled={isClosed} className="w-full rounded-lg border border-slate-300 p-3 disabled:bg-slate-50 outline-none focus:border-indigo-600" value={formData.area_sqm} onChange={e => updateField('area_sqm', e.target.value)} />
            </div>
          </div>

          <div className="flex items-center pt-2">
            <input type="checkbox" disabled={isClosed} id="furnished-edit" className="h-5 w-5 rounded border-slate-300 text-indigo-600" checked={formData.is_furnished} onChange={e => updateField('is_furnished', e.target.checked)} />
            <label htmlFor="furnished-edit" className="ml-2 block text-sm font-medium text-slate-700">Fully Furnished</label>
          </div>
          
          <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Latitude</label>
              <input type="number" step="0.000001" disabled={isClosed} className="w-full rounded-lg border border-slate-300 p-3 disabled:bg-slate-50 outline-none focus:border-indigo-600 text-sm" value={formData.lat} onChange={e => updateField('lat', parseFloat(e.target.value) || 0)} />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Longitude</label>
              <input type="number" step="0.000001" disabled={isClosed} className="w-full rounded-lg border border-slate-300 p-3 disabled:bg-slate-50 outline-none focus:border-indigo-600 text-sm" value={formData.lng} onChange={e => updateField('lng', parseFloat(e.target.value) || 0)} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
