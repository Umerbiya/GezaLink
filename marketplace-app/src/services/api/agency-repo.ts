import type { ContractOutputs } from '@Gezalink/api-client';

import { apiClient } from '@/lib/api';

/** The agency account (S6.4): the caller's own page, the URL-name check, create and edit. The doors are S3.5's SQL functions. */

export type MyAgency = NonNullable<ContractOutputs['identity.getMyAgency']['agency']>;
export interface AgencyForm {
  business_name: string;
  about_en: string | null;
  about_am: string | null;
  office_address: string | null;
  office_phone: string | null;
  website: string | null;
  languages: string[];
}

type Res<T> = { data: T; error: null } | { data: null; error: { message: string } };
function unwrap<T>(res: Res<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export const fetchMyAgency = async (): Promise<MyAgency | null> => unwrap(await apiClient.contract('identity.getMyAgency', {})).agency;
export const checkAgencySlug = async (slug: string): Promise<boolean> => unwrap(await apiClient.contract('identity.isAgencySlugAvailable', { slug })).available;
export const createAgency = async (slug: string, form: AgencyForm) => unwrap(await apiClient.contract('identity.becomeAgency', { slug, ...form }));
export const saveAgency = async (form: AgencyForm): Promise<MyAgency> => unwrap(await apiClient.contract('identity.updateAgency', form));
