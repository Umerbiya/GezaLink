'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';

export type Result<T> = { data?: T; error?: string };

// ============================================================================
// RE-UNLOCK CONTACT LINKS (returning authenticated user)
// ============================================================================
export async function reUnlockContactLinks(listingId: string): Promise<Result<{
  subcity_whatsapp: string;
  subcity_telegram: string | null;
}>> {
  const { data: { user }, error: sessionError } = await getServerSession();
  if (sessionError || !user) return { error: 'UNAUTHENTICATED' };

  const lead = await prisma.lead.findFirst({
    where: { listing_id: listingId, authenticated_prospect_id: user.id },
  });
  if (!lead) return { error: 'NO_LEAD_FOUND' };
  if (!lead.assigned_subcity_admin_id) return { error: 'ADMIN_PHONE_NOT_CONFIGURED' };

  const admin = await prisma.subCityAdminProfile.findUnique({
    where: { id: lead.assigned_subcity_admin_id },
    select: { subcity_phone_number: true },
  });
  if (!admin?.subcity_phone_number) return { error: 'ADMIN_PHONE_NOT_CONFIGURED' };

  const listing = await prisma.listing.findUnique({
    where: { id: listingId }, select: { title: true },
  });

  const phone = admin.subcity_phone_number.replace(/^\+/, '');
  return {
    data: {
      subcity_whatsapp: `https://wa.me/${phone}?text=${encodeURIComponent(`I'm interested in: ${listing?.title ?? ''}`)}`,
      subcity_telegram: `https://t.me/+${phone}`,
    },
  };
}
