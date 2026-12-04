import { redirect } from 'next/navigation';

/** The v1 name of the settings editor. It stays a route (its rule is `/admin/settings`'s) so a bookmark or an old link still lands. */
export default function SystemConfigRedirect() {
  redirect('/admin/settings');
}
