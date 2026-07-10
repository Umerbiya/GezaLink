import type { DashboardStats, SubCityOption } from '@/types';
import { rpc } from './rpc';

export function getDashboard() {
  return rpc<DashboardStats>('get_broker_dashboard');
}

export function listSubCities() {
  return rpc<SubCityOption[]>('list_sub_cities');
}
