import type { CityOption, SubCityOption } from '@/types';
import { rpc } from './rpc';

export interface BrokerApplicationValues {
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
}

/** Full fields of the current user's most recent application, for reapply pre-fill. */
export interface LastBrokerApplication {
  status: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  subcity_id: string | null;
  company_name: string | null;
  years_experience: string | null;
  national_id_number: string | null;
  business_license_no: string | null;
  national_id_url: string | null;
  profile_photo_url: string | null;
  business_license_url: string | null;
  additional_doc_urls: string[];
}

export function getMyLastApplication() {
  return rpc<LastBrokerApplication | null>('get_my_last_broker_application');
}

export function listCities() {
  return rpc<CityOption[]>('list_cities');
}

export function listPublicSubCities() {
  return rpc<SubCityOption[]>('list_sub_cities');
}

export function submitBrokerApplication(values: BrokerApplicationValues) {
  return rpc<{ reference: string; application_id: string }>('submit_broker_application', {
    p_payload: {
      full_name: values.full_name.trim(),
      phone: values.phone.trim(),
      email: values.email.trim() || null,
      subcity_id: values.subcity_id,
      company_name: values.company_name.trim() || null,
      years_experience: values.years_experience || null,
      national_id_number: values.national_id_number.trim(),
      business_license_no: values.business_license_no.trim() || null,
      national_id_url: values.national_id_url || null,
      profile_photo_url: values.profile_photo_url || null,
      business_license_url: values.business_license_url || null,
      additional_doc_urls: values.additional_doc_urls,
    },
  });
}
