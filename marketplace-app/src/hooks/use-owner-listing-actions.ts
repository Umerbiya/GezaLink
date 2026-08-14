import { Alert } from 'react-native';

import { useTranslation } from '@/providers/locale-provider';
import {
  clearDiscount,
  deleteListing,
  friendlyListingError,
  renewListing,
  submitListingForReview,
} from '@/services/supabase/owner-listings-repo';

interface ListingRef {
  id: string;
  title: string;
}

/**
 * Confirm-then-mutate flows for an owner's own listing (submit for review, renew,
 * delete) — shared between the "My Listings" list and the listing detail screen so
 * the confirmation copy and error handling never drift between the two.
 */
export function useOwnerListingActions(handlers: {
  onSubmitted?: (listing: ListingRef) => void;
  onRenewed?: (listing: ListingRef) => void;
  onDeleted?: (listing: ListingRef) => void;
  onDiscountEnded?: (listing: ListingRef) => void;
}) {
  const { t } = useTranslation();

  const confirmSubmit = (listing: ListingRef) => {
    Alert.alert(
      t('owner.submitForReviewTitle'),
      t('owner.submitForReviewBody', { title: listing.title }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('owner.submitConfirm'),
          onPress: async () => {
            try {
              await submitListingForReview(listing.id);
              handlers.onSubmitted?.(listing);
            } catch (err) {
              Alert.alert(t('owner.submitFailedTitle'), friendlyListingError(err));
            }
          },
        },
      ],
    );
  };

  const confirmRenew = (listing: ListingRef) => {
    Alert.alert(t('owner.renewListingTitle'), t('owner.renewListingBody', { title: listing.title }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('owner.renewConfirm'),
        onPress: async () => {
          try {
            await renewListing(listing.id);
            handlers.onRenewed?.(listing);
          } catch (err) {
            Alert.alert(t('owner.renewFailedTitle'), friendlyListingError(err));
          }
        },
      },
    ]);
  };

  const confirmDelete = (listing: ListingRef) => {
    Alert.alert(t('owner.deleteListingTitle'), t('owner.deleteListingBody', { title: listing.title }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteListing(listing.id);
            handlers.onDeleted?.(listing);
          } catch (err) {
            Alert.alert(t('owner.deleteFailedTitle'), friendlyListingError(err));
          }
        },
      },
    ]);
  };

  const confirmEndDiscount = (listing: ListingRef) => {
    Alert.alert(t('owner.endDiscountTitle'), t('owner.endDiscountBody', { title: listing.title }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('owner.endDiscountConfirm'),
        style: 'destructive',
        onPress: async () => {
          try {
            await clearDiscount(listing.id);
            handlers.onDiscountEnded?.(listing);
          } catch (err) {
            Alert.alert(t('owner.endDiscountFailedTitle'), friendlyListingError(err));
          }
        },
      },
    ]);
  };

  return { confirmSubmit, confirmRenew, confirmDelete, confirmEndDiscount };
}
