import { redirect } from 'next/navigation';

/** The v1 members list. Everyone is at `/admin/users` since S6.2. */
export default function TenantsRedirect() {
  redirect('/admin/users');
}
