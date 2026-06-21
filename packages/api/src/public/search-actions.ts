'use server';

import { prisma } from '@kiraylink/database';
import { getServerSession } from '../auth';
import { revalidatePath } from 'next/cache';

export async function saveSearchAction(filtersJson: string, rawParams: string) {
  try {
    const { data: { user }, error } = await getServerSession();
    if (error || !user) {
      return { error: 'UNAUTHENTICATED' };
    }

    const profile = await prisma.profile.findUnique({
      where: { id: user.id }
    });

    if (!profile) return { error: 'UNAUTHENTICATED' };

    const filters = JSON.parse(filtersJson);

    // Simple naming logic
    const propertyType = filters.property_type ? filters.property_type.join(', ') : 'Properties';
    const purpose = filters.purpose === 'sale' ? 'for Sale' : filters.purpose === 'rent' ? 'for Rent' : '';
    const name = `Search: ${propertyType} ${purpose}`.trim();

    // SavedSearch model does not exist in the database yet.
    // This is a placeholder for future implementation.
    console.log('saveSearchAction called with', { user_id: user.id, name, filters });

    revalidatePath('/saved/searches');
    return { success: true };
  } catch (err) {
    console.error('saveSearchAction error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
