import { useRouter } from 'expo-router';
import { Alert } from 'react-native';

import { errorCode, listingErrorMessage } from '@/lib/listing-errors';
import type { ListingAction } from '@/lib/listing-status';
import { useTranslation } from '@/providers/locale-provider';
import {
  archiveListing,
  cancelSubmission,
  closeListing,
  fetchSubmitPlan,
  pauseListing,
  reopenListing,
  resumeListing,
  submitListing,
  type DoorResult,
} from '@/services/api/my-listings-repo';

export interface ListingRef {
  id: string;
  title: string;
  status: string;
  purpose: 'rent' | 'sale';
}

/**
 * The status actions on a lister's own listing (S3.6): edit, submit, pause, resume, renew, close as rented or sold, back to live,
 * delete. Shared by the My listings list and the listing's own screen, so the confirmations and the refusals read the same in both.
 * Every one goes through a SQL-guarded door on the server; a refusal comes back as a bare code and is shown in the app's language.
 * `onChanged` runs after a door has moved the listing, so the screen can read it again.
 */
export function useListingActions(onChanged: (result?: DoorResult) => void) {
  const router = useRouter();
  const { t } = useTranslation();

  const fail = (listing: ListingRef, err: unknown) => {
    const code = errorCode(err);
    if (code === 'phone_not_verified') {
      Alert.alert(t('lister.gate.phoneTitle'), t('lister.gate.phoneBody'), [
        { text: t('lister.cancel'), style: 'cancel' },
        { text: t('lister.gate.verifyPhone'), onPress: () => router.push('/verify-phone') },
      ]);
      return;
    }
    if (code === 'incomplete_listing') {
      Alert.alert(t('listingError.incomplete_listing'), undefined, [
        { text: t('lister.cancel'), style: 'cancel' },
        { text: t('lister.action.edit'), onPress: () => router.push({ pathname: '/my-listings/[id]/edit', params: { id: listing.id } }) },
      ]);
      return;
    }
    Alert.alert(listingErrorMessage(err, t));
  };

  /** `review` doors (submit, renew) put a listing in front of the checks, so they say where it ended up: live, or waiting for a moderator. */
  const perform = async (listing: ListingRef, door: () => Promise<DoorResult>, review = false) => {
    try {
      const result = await door();
      onChanged(result);
      if (review && result.status === 'active') Alert.alert(t('lister.wentLive'));
      else if (review && result.status === 'pending_review') Alert.alert(t('lister.submittedForReview'));
    } catch (err) {
      fail(listing, err);
    }
  };

  const confirm = (title: string, confirmLabel: string, destructive: boolean, run: () => void) =>
    Alert.alert(title, undefined, [
      { text: t('lister.cancel'), style: 'cancel' },
      { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: run },
    ]);

  const act = (listing: ListingRef, action: ListingAction) => {
    switch (action) {
      case 'edit':
        router.push({ pathname: '/my-listings/[id]/edit', params: { id: listing.id } });
        return;
      case 'submit':
        // With billing on and nothing in stock a submit is a payment, whose price and duration are picked on the review step.
        void fetchSubmitPlan(listing.id)
          .then((plan) => {
            if (plan.mode === 'payment') router.push({ pathname: '/my-listings/[id]/edit', params: { id: listing.id } });
            else confirm(t('lister.confirmSubmit'), t('lister.action.submit'), false, () => void perform(listing, () => submitListing(listing.id), true));
          })
          .catch((err) => fail(listing, err));
        return;
      case 'pay':
        void fetchSubmitPlan(listing.id)
          .then((plan) => {
            if (plan.order) router.push({ pathname: '/orders/[id]', params: { id: plan.order.id } });
            else Alert.alert(t('posting.awaiting'));
          })
          .catch((err) => fail(listing, err));
        return;
      case 'cancelSubmission':
        void perform(listing, () => cancelSubmission(listing.id));
        return;
      case 'pause':
        confirm(t('lister.confirmPause'), t('lister.action.pause'), false, () => void perform(listing, () => pauseListing(listing.id)));
        return;
      case 'resume':
        void perform(listing, () => resumeListing(listing.id));
        return;
      case 'reopen':
        void perform(listing, () => reopenListing(listing.id));
        return;
      case 'boost':
        router.push({ pathname: '/my-listings/[id]/boost', params: { id: listing.id } });
        return;
      case 'renew':
        router.push({ pathname: '/my-listings/[id]/renew', params: { id: listing.id } });
        return;
      case 'markRented':
        confirm(t('lister.closeTitle'), t('lister.closeRented'), false, () => void perform(listing, () => closeListing(listing.id, 'rented')));
        return;
      case 'markSold':
        confirm(t('lister.closeTitle'), t('lister.closeSold'), false, () => void perform(listing, () => closeListing(listing.id, 'sold')));
        return;
      case 'archive':
        confirm(t('lister.confirmArchive'), t('lister.action.archive'), true, () => void perform(listing, () => archiveListing(listing.id)));
        return;
    }
  };

  return { act };
}
