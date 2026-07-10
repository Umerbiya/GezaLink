import { Stack } from 'expo-router';
import React, { createContext, useContext, useMemo, useState } from 'react';

export interface ApplyForm {
  full_name: string;
  phone: string;
  email: string;
  subcity_id: string;
  company_name: string;
  years_experience: string;
  national_id_number: string;
  business_license_no: string;
  national_id_url: string;
  profile_photo_url: string;
  business_license_url: string;
  additional_doc_urls: string[];
  phone_verified: boolean;
  reference: string;
}

const EMPTY: ApplyForm = {
  full_name: '',
  phone: '',
  email: '',
  subcity_id: '',
  company_name: '',
  years_experience: '',
  national_id_number: '',
  business_license_no: '',
  national_id_url: '',
  profile_photo_url: '',
  business_license_url: '',
  additional_doc_urls: [],
  phone_verified: false,
  reference: '',
};

interface Ctx {
  form: ApplyForm;
  update: (patch: Partial<ApplyForm>) => void;
  reset: () => void;
}

const ApplyContext = createContext<Ctx | null>(null);

export function useApplyForm(): Ctx {
  const ctx = useContext(ApplyContext);
  if (!ctx) throw new Error('useApplyForm must be used within the apply layout');
  return ctx;
}

export default function ApplyLayout() {
  const [form, setForm] = useState<ApplyForm>(EMPTY);
  const value = useMemo<Ctx>(
    () => ({
      form,
      update: (patch) => setForm((f) => ({ ...f, ...patch })),
      reset: () => setForm(EMPTY),
    }),
    [form],
  );
  return (
    <ApplyContext.Provider value={value}>
      <Stack screenOptions={{ headerShown: false }} />
    </ApplyContext.Provider>
  );
}
