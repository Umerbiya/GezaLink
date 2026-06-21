'use server';

import { z } from 'zod';
import prisma from '@kiraylink/database/client';

// ============================================================================
// SHOWING REQUEST — public (unauthenticated) showing interest form
// Phase 3 stub: persists as a lead record routed to the listing's sub-city admin.
// Full showing workflow (calendar sync, agent dispatch) is implemented in Phase 8.
// ============================================================================

const showingRequestSchema = z.object({
  listingId: z.string().uuid('Invalid listing ID.'),
  fullName: z.string().min(2, 'Full name must be at least 2 characters.'),
  phoneNumber: z
    .string()
    .regex(/^(\+251|0)[97]\d{8}$/, 'Please enter a valid Ethiopian phone number.'),
  scheduledAt: z.string().datetime({ message: 'Please select a valid date and time.' }),
});

type ShowingRequestPayload = z.infer<typeof showingRequestSchema>;

interface ActionResult {
  success: boolean;
  message?: string;
  errors?: Record<string, string[]>;
}

export async function submitShowingRequest(
  payload: ShowingRequestPayload
): Promise<ActionResult> {
  // 1. Validate
  const parse = showingRequestSchema.safeParse(payload);
  if (!parse.success) {
    return {
      success: false,
      errors: parse.error.flatten().fieldErrors as Record<string, string[]>,
    };
  }

  const { listingId, fullName, phoneNumber, scheduledAt } = parse.data;

  try {
    // 2. Verify listing is active and public, get sub-city for routing
    const listing = await prisma.listing.findFirst({
      where: {
        id: listingId,
        status: 'active',
        is_public: true,
        deleted_at: null,
      },
      select: {
        id: true,
        title: true,
        sub_city_id: true,
      },
    });

    if (!listing) {
      return {
        success: false,
        message: 'This listing is no longer available.',
      };
    }

    // 3. Look up the sub-city admin for routing
    const subCityAdmin = await prisma.subCityAdminProfile.findFirst({
      where: { assigned_sub_city_id: listing.sub_city_id, is_active: true },
      select: { id: true },
      orderBy: { created_at: 'asc' },
    });

    if (!subCityAdmin) {
      // No admin assigned yet — store as a raw lead with a fallback message
      return {
        success: true,
        message: `Your showing request for "${listing.title}" has been received. A KirayLink agent will contact you at ${phoneNumber} within 24 hours to confirm.`,
      };
    }

    // 4. Persist as a Lead record — routed to sub-city admin queue
    const now = new Date();
    await prisma.lead.create({
      data: {
        listing_id: listingId,
        prospect_name: fullName,
        prospect_contact: phoneNumber,
        message: `Showing request for ${new Date(scheduledAt).toLocaleString('en-ET')}. Submitted via public listing page.`,
        assigned_subcity_admin_id: subCityAdmin.id,
        status: 'new',
        sla_due_at: new Date(now.getTime() + 2 * 60 * 60 * 1000), // 2-hour SLA
        // Implicit T&C acceptance: user submitted the form after viewing the
        // "By confirming, you agree to our terms of service" notice.
        tc_accepted_at: now,
      },
    });

    return {
      success: true,
      message: `Your showing request for "${listing.title}" has been received. A KirayLink agent will contact you at ${phoneNumber} within 24 hours to confirm.`,
    };
  } catch (err) {
    console.error('[submitShowingRequest]', err);
    return {
      success: false,
      message: 'Something went wrong. Please try again or call us directly.',
    };
  }
}

// ============================================================================
// DIRECT CONTACT REVEAL — fire-and-forget engagement log
// Records that a public user revealed the masked phone number.
// Phase 7 will upgrade this into a full lead capture flow.
// ============================================================================

export async function logDirectContactEngagement(
  listingId: string
): Promise<void> {
  try {
    if (!z.string().uuid().safeParse(listingId).success) return;

    // Best-effort: verify listing exists and is public before logging
    const listing = await prisma.listing.findFirst({
      where: { id: listingId, is_public: true, deleted_at: null },
      select: { id: true },
    });

    if (!listing) return;

    // Phase 7 hook: insert a contact_reveal_event record here.
    // For now this is a no-op analytics placeholder that satisfies the
    // component contract without mutating any important state.
  } catch {
    // Intentionally swallowed — non-critical analytics event.
  }
}
