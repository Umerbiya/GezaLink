import { redirect } from 'next/navigation';

/** The v1 staff list. Staff are managed at `/admin/staff` since S6.2. */
export default function AdministrativeRedirect() {
  redirect('/admin/staff');
}
