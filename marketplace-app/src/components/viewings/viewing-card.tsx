import { CalendarPlus, MapPin } from 'lucide-react-native';
import { File, Paths } from 'expo-file-system';
import { useState } from 'react';
import { Alert, Linking, Platform, Pressable, Share, View } from 'react-native';

import { SlotPicker, emptyRow, type PickerRow } from '@/components/viewings/slot-picker';
import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { viewingErrorMessage } from '@/lib/viewing-errors';
import { formatSlot, isOpen, mapsUrl, slotFromPick, STATUS_TONE, TONE_CLASSES, validateViewingSlots, VIEWING_LIMITS } from '@/lib/viewings';
import { useTranslation } from '@/providers/locale-provider';
import {
  cancelViewing,
  completeViewing,
  confirmViewing,
  declineViewing,
  fetchViewingCalendar,
  markViewingNoShow,
  rescheduleViewing,
  type ViewingSlot,
  type ViewingView,
} from '@/services/api/viewings-repo';

type Mode = 'confirm' | 'decline' | 'reschedule' | 'cancel' | null;

/**
 * A viewing as the person looking at it should see it (S5.3). The buttons are the server's answer (`viewing.can`): the side that did not
 * propose the times confirms one, the lister declines, proposes other times or records how it went, and either side cancels.
 *
 * THE LOCATION: the exact pin and the lister's meeting note are in the data only once the viewing is confirmed (the server leaves them out
 * before that), so this card cannot show them early; until then it says when they will appear.
 */
export function ViewingCard({
  viewing: initial,
  onChange,
  onPress,
  showListing = true,
}: {
  viewing: ViewingView;
  onChange?: (viewing: ViewingView) => void;
  /** Opens the viewing's own screen; omitted on that screen. */
  onPress?: () => void;
  showListing?: boolean;
}) {
  const { t, locale } = useTranslation();
  const [v, setV] = useState(initial);
  const [mode, setMode] = useState<Mode>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [meeting, setMeeting] = useState('');
  const [rows, setRows] = useState<PickerRow[]>([emptyRow()]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();

  const tone = TONE_CLASSES[STATUS_TONE[v.status]];
  const open = isOpen(v.status);
  const lister = v.my_role === 'lister';
  // the moment the card was drawn: it decides which proposed times are still ahead, and it is fixed for one render pass
  const [now] = useState(() => Date.now());
  const future = v.slots.filter((s) => Date.parse(s.starts_at) > now);
  const shown = v.status === 'confirmed' || v.status === 'completed';

  const apply = (next: ViewingView, done: string) => {
    setV(next);
    setMode(null);
    setNote('');
    setMeeting('');
    setPick(null);
    Alert.alert(t(`viewing.done.${done}` as never));
    onChange?.(next);
  };

  const run = async (fn: () => Promise<ViewingView>, done: string) => {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      apply(await fn(), done);
    } catch (err) {
      setProblem(viewingErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  const confirmAsk = (title: string, body: string, label: string, fn: () => void, destructive = false) =>
    Alert.alert(title, body, [
      { text: t('viewing.action.back'), style: 'cancel' },
      { text: label, style: destructive ? 'destructive' : 'default', onPress: fn },
    ]);

  const sendReschedule = () => {
    const slots = rows.map((r) => slotFromPick(r.day, r.time));
    if (slots.some((s) => s === null)) return setProblem(viewingErrorMessage({ message: 'viewing_slots_invalid' }, t));
    const real = slots as ViewingSlot[];
    const bad = validateViewingSlots(real, new Date());
    if (bad) return setProblem(viewingErrorMessage({ message: bad }, t));
    void run(() => rescheduleViewing(v.id, real, meeting, note), 'rescheduled');
  };

  // "Add to calendar": the `.ics` of a confirmed viewing. iOS shares the file (the sheet offers Calendar); Android has no way to hand a file to
  // another app without a native module this build does not carry, so it shares the details as text.
  const addToCalendar = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const cal = await fetchViewingCalendar(v.id);
      if (Platform.OS === 'ios') {
        const file = new File(Paths.cache, cal.filename);
        if (file.exists) file.delete();
        file.create();
        file.write(cal.ics);
        await Share.share({ url: file.uri });
      } else {
        const when = v.confirmed_slot ? formatSlot(v.confirmed_slot, locale) : '';
        await Share.share({ title: cal.filename, message: [v.listing.title, v.listing.reference_number, when, v.listing.area, v.meeting_note ?? ''].filter(Boolean).join('\n') });
      }
    } catch (err) {
      setProblem(viewingErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  const turn = open && v.status !== 'confirmed' ? (v.awaiting_me ? t('viewing.turn.yours') : t('viewing.turn.theirs', { name: v.counterpart.name })) : null;

  const body = (
    <View className="gap-3">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1 gap-0.5">
          {showListing ? (
            <Body className="font-semibold" numberOfLines={1}>
              {v.listing.title}
            </Body>
          ) : null}
          {showListing ? <Caption selectable className="text-ink-muted">{v.listing.reference_number}</Caption> : null}
          <Caption className="text-ink-muted">{t('viewing.card.withName', { name: v.counterpart.name })}</Caption>
        </View>
        <View className={cn('rounded-pill px-2.5 py-1', tone.bg)}>
          <Caption className={cn('font-semibold', tone.text)}>{t(`viewing.status.${v.status}` as never)}</Caption>
        </View>
      </View>

      {v.confirmed_slot ? (
        <Body className="text-[20px] font-bold">{formatSlot(v.confirmed_slot, locale)}</Body>
      ) : open ? (
        <View className="gap-1">
          <Caption className="text-ink-muted">{t(v.awaiting_me ? 'viewing.card.proposedByThem' : 'viewing.card.proposedByMe')}</Caption>
          {v.slots.map((s) => (
            <Body key={s.starts_at} className={cn('text-[15px] font-medium', Date.parse(s.starts_at) <= now && 'text-ink-muted line-through')}>
              {formatSlot(s, locale)}
            </Body>
          ))}
        </View>
      ) : null}

      {v.seeker_note ? <Caption className="text-ink-muted">{t('viewing.card.note', { note: v.seeker_note })}</Caption> : null}
      {v.status === 'declined' && v.decline_reason ? <Caption className="text-ink-muted">{t('viewing.card.reason', { reason: v.decline_reason })}</Caption> : null}
      {v.status === 'cancelled' && v.cancel_reason && !/^[a-z_]+$/.test(v.cancel_reason) ? <Caption className="text-ink-muted">{t('viewing.card.reason', { reason: v.cancel_reason })}</Caption> : null}
      {v.cancel_reason === 'listing_unavailable' ? <Caption className="text-ink-muted">{t('viewing.card.listingGone')}</Caption> : null}
      {turn ? <Caption className={v.awaiting_me ? 'font-semibold' : 'text-ink-muted'}>{turn}</Caption> : null}

      {shown && v.location ? (
        <View className="gap-1.5 rounded-field border border-card-border bg-brand-tint/40 p-3">
          <View className="flex-row items-center gap-2">
            <MapPin size={16} color="#0F766E" strokeWidth={2} />
            <Body className="font-semibold">{t('viewing.location.title')}</Body>
          </View>
          <Caption>{v.location.area}</Caption>
          <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(mapsUrl(v.location!.lat, v.location!.lng))}>
            <Body className="text-[14px] font-semibold text-brand-primary">{t('viewing.location.open')}</Body>
          </Pressable>
          {v.meeting_note ? <Caption className="text-ink-muted">{t('viewing.location.meetingNote', { note: v.meeting_note })}</Caption> : null}
        </View>
      ) : open && !lister ? (
        <Caption className="text-ink-muted">{t('viewing.location.hidden')}</Caption>
      ) : null}
    </View>
  );

  return (
    <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
      {onPress ? (
        <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}>
          {body}
        </Pressable>
      ) : (
        body
      )}

      {problem ? <Caption className="text-danger">{problem}</Caption> : null}

      {mode === 'confirm' ? (
        <View className="gap-3 rounded-field bg-brand-tint/40 p-3">
          <Caption className="font-semibold">{t('viewing.action.pickOne')}</Caption>
          {future.map((s) => (
            <Pressable
              key={s.starts_at}
              accessibilityRole="radio"
              accessibilityState={{ selected: pick === s.starts_at }}
              onPress={() => setPick(s.starts_at)}
              className="flex-row items-center gap-3"
            >
              <View className={cn('h-5 w-5 items-center justify-center rounded-full border-2', pick === s.starts_at ? 'border-brand-primary' : 'border-card-border')}>
                {pick === s.starts_at ? <View className="h-2.5 w-2.5 rounded-full bg-brand-primary" /> : null}
              </View>
              <Body className="text-[15px]">{formatSlot(s, locale)}</Body>
            </Pressable>
          ))}
          {lister ? (
            <>
              <InputField label={t('viewing.action.meetingNote')} value={meeting} maxLength={VIEWING_LIMITS.meetingNoteMax} onChangeText={setMeeting} multiline />
              <Caption className="text-ink-muted">{t('viewing.action.meetingNoteHelp')}</Caption>
            </>
          ) : null}
          <View className="flex-row gap-2">
            <Button label={t('viewing.action.confirm')} loading={busy} disabled={!pick} onPress={() => void run(() => confirmViewing(v.id, pick!, lister ? meeting : undefined), 'confirmed')} />
            <Button label={t('viewing.action.back')} variant="ghost" disabled={busy} onPress={() => setMode(null)} />
          </View>
        </View>
      ) : mode === 'decline' || mode === 'cancel' ? (
        <View className="gap-3 rounded-field bg-brand-tint/40 p-3">
          <InputField label={t('viewing.action.reasonOptional')} value={note} maxLength={VIEWING_LIMITS.reasonMax} onChangeText={setNote} multiline />
          <View className="flex-row gap-2">
            <Button
              label={t(mode === 'decline' ? 'viewing.action.confirmDecline' : 'viewing.action.confirmCancel')}
              variant="danger"
              loading={busy}
              onPress={() => void run(() => (mode === 'decline' ? declineViewing(v.id, note) : cancelViewing(v.id, note)), mode === 'decline' ? 'declined' : 'cancelled')}
            />
            <Button label={t('viewing.action.back')} variant="ghost" disabled={busy} onPress={() => setMode(null)} />
          </View>
        </View>
      ) : mode === 'reschedule' ? (
        <View className="gap-3 rounded-field bg-brand-tint/40 p-3">
          <SlotPicker rows={rows} onChange={setRows} />
          <InputField label={t('viewing.action.meetingNote')} value={meeting} maxLength={VIEWING_LIMITS.meetingNoteMax} onChangeText={setMeeting} multiline />
          <InputField label={t('viewing.action.noteOptional')} value={note} maxLength={VIEWING_LIMITS.noteMax} onChangeText={setNote} multiline />
          <View className="flex-row gap-2">
            <Button label={t('viewing.action.sendTimes')} loading={busy} onPress={sendReschedule} />
            <Button label={t('viewing.action.back')} variant="ghost" disabled={busy} onPress={() => setMode(null)} />
          </View>
        </View>
      ) : (
        <View className="flex-row flex-wrap gap-2">
          {v.can.confirm ? (
            <Button
              label={t('viewing.action.confirm')}
              disabled={busy}
              onPress={() => {
                setProblem(undefined);
                setPick(future.length === 1 ? future[0]!.starts_at : null);
                setMode('confirm');
              }}
            />
          ) : null}
          {v.can.complete ? (
            <Button
              label={t('viewing.action.complete')}
              loading={busy}
              onPress={() => confirmAsk(t('viewing.action.complete'), t('viewing.action.completeHelp'), t('viewing.action.complete'), () => void run(() => completeViewing(v.id), 'completed'))}
            />
          ) : null}
          {v.can.no_show ? (
            <Button
              label={t('viewing.action.noShow')}
              variant="secondary"
              disabled={busy}
              onPress={() => confirmAsk(t('viewing.action.noShow'), t('viewing.action.noShowHelp'), t('viewing.action.noShow'), () => void run(() => markViewingNoShow(v.id), 'noShow'), true)}
            />
          ) : null}
          {v.can.reschedule ? (
            <Button
              label={t('viewing.action.reschedule')}
              variant="secondary"
              disabled={busy}
              onPress={() => {
                setProblem(undefined);
                setRows([emptyRow()]);
                setMode('reschedule');
              }}
            />
          ) : null}
          {v.can.decline ? (
            <Button
              label={t('viewing.action.decline')}
              variant="ghost"
              disabled={busy}
              onPress={() => {
                setProblem(undefined);
                setNote('');
                setMode('decline');
              }}
            />
          ) : null}
          {v.can.cancel ? (
            <Button
              label={t('viewing.action.cancel')}
              variant="ghost"
              disabled={busy}
              onPress={() => {
                setProblem(undefined);
                setNote('');
                setMode('cancel');
              }}
            />
          ) : null}
          {v.status === 'confirmed' && v.confirmed_slot ? (
            <Button
              label={t('viewing.action.addToCalendar')}
              variant="secondary"
              disabled={busy}
              leftIcon={<CalendarPlus size={18} color="#0F766E" strokeWidth={2} />}
              onPress={() => void addToCalendar()}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}
