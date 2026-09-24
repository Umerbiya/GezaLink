import { redirect } from 'next/navigation';

// CommissionSetting (the legacy singleton this page used to edit) is deleted —
// it had zero downstream callers in the actual close-time commission math,
// which resolves exclusively through CommissionRule. See
// doc/crm_domain_architecture_third_order_review_sep23.md §17 Phase 1.
export default function CommissionSettingsPage() {
  redirect('/admin/commission/rules');
}
