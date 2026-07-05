import { SavedListingsClient } from './SavedListingsClient';

export const metadata = {
  title: 'Saved Listings | Gezalink',
};

export default function SavedListingsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Saved Listings</h1>
      <SavedListingsClient />
    </div>
  );
}
