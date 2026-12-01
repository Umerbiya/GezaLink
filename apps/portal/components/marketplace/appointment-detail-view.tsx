'use client';

import { tgLink, waLink } from '@/lib/contact-links';
import Image from 'next/image';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Calendar,
  Clock,
  Tag,
  MapPin,
  Phone,
  MessageCircle,
  Send,
  ChevronRight,
  Check,
  Headset,
  UserCheck,
} from 'lucide-react';
import { cancelShowing, type TenantShowing } from '@Gezalink/api/public/showings';
import type { ContactChannels } from '@Gezalink/api/public/contact-channels';
import {
  appointmentStageIndex,
  appointmentStageOrder,
  appointmentStages,
  isCancelledStage,
  isShowingExpired,
  showingDisplayStage,
  toRawStatus,
} from '@/lib/appointment-status';
import { useSessionRecovery } from '@/hooks/use-session-recovery';
import { cn, formatEtb, priceUnitForPurpose, formatViewingDate, formatViewingTime } from '@/lib/utils';
import { shouldBypassOptimizer } from '@/lib/image-opt';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Link, useRouter } from '@/i18n/navigation';

/** Horizontal progress stepper: requested → dispatched → scheduled → confirmed → completed. */
function StageStepper({ current }: { current: string }) {
  const t = useTranslations('appointments');
  const currentIndex = appointmentStageIndex(toRawStatus(current));
  return (
    <div className="flex items-start">
      {appointmentStageOrder.map((stage, i) => {
        const reached = i <= currentIndex;
        const isLast = i === appointmentStageOrder.length - 1;
        return (
          <div key={stage} className={cn('flex flex-col items-center', !isLast && 'flex-1')}>
            <div className="flex w-full items-center">
              <span
                className={cn(
                  'grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold',
                  reached ? 'bg-brand text-primary-foreground' : 'bg-muted text-muted-foreground',
                )}
              >
                {reached ? <Check className="size-3.5" /> : i + 1}
              </span>
              {!isLast && (
                <span className={cn('mx-1 h-0.5 flex-1', i < currentIndex ? 'bg-brand' : 'bg-muted')} />
              )}
            </div>
            <span
              className={cn(
                'mt-1.5 text-center text-[10px] font-semibold',
                reached ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {t(`stage.${appointmentStages[stage].key}.label`)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function DetailRow({ icon: Icon, label, value }: { icon: typeof Calendar; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-light text-brand-text">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-sm font-semibold">{value}</p>
      </div>
    </div>
  );
}

/**
 */
export function AppointmentDetailView({
  showing,
  channels,
}: {
  showing: TenantShowing;
  channels: ContactChannels;
}) {
  const t = useTranslations('appointments');
  const router = useRouter();
  const recoverSession = useSessionRecovery();
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const raw = toRawStatus(showing.status);
  const expired = isShowingExpired(showing);
  const cancelled = isCancelledStage(raw);
  const completed = raw === 'completed';
  const stage = showingDisplayStage(showing);
  const StageIcon = stage.icon;

  // Once the rep has started (or it's finished/cancelled/expired) there's nothing to
  // cancel — an expired viewing is rescheduled through the call center instead.
  const canCancel = !cancelled && !completed && !expired && raw !== 'in_progress';

  const purposeLabel = showing.listing.purpose === 'sale' ? t('detail.forSale') : t('detail.forRent');
  const heroTone = cancelled || expired ? 'bg-danger/10 text-danger' : completed ? 'bg-muted text-muted-foreground' : 'bg-brand-light text-brand-text';

  // Split from `handleCancel` so the post-re-auth replay doesn't re-prompt: the
  // tenant already confirmed before the session drift was discovered.
  const confirmedCancel = async () => {
    setCancelling(true);
    setError(null);
    const res = await cancelShowing(showing.id);
    setCancelling(false);
    if (recoverSession(res, () => void confirmedCancel())) return;
    if (res.error) {
      setError(t('detail.cancelError'));
      return;
    }
    router.refresh();
  };

  const handleCancel = async () => {
    if (!window.confirm(t('detail.cancelConfirm'))) return;
    await confirmedCancel();
  };

  const rescheduleChannels = [
    channels.callCenterPhone && { key: 'call', icon: Phone, label: t('detail.call'), href: `tel:${channels.callCenterPhone}` },
    channels.companyWhatsapp && { key: 'wa', icon: MessageCircle, label: t('detail.whatsapp'), href: waLink(channels.companyWhatsapp) },
    channels.companyTelegram && { key: 'tg', icon: Send, label: t('detail.telegram'), href: tgLink(channels.companyTelegram) },
  ].filter(Boolean) as { key: string; icon: typeof Phone; label: string; href: string }[];

  return (
    <div className="space-y-4">
      <Link href="/appointments" className="inline-flex items-center gap-1 rounded-sm text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        ← {t('back')}
      </Link>

      {/* Status hero */}
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card p-6 text-center">
        <span className={cn('grid size-14 place-items-center rounded-full', heroTone)}>
          <StageIcon className="size-6" />
        </span>
        <div>
          <h1 className="text-lg font-bold">{t(`stage.${stage.key}.label`)}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t(`stage.${stage.key}.description`)}</p>
        </div>
        {!cancelled && !expired && (
          <span className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-brand-light px-3 py-1.5 text-xs font-semibold text-brand-text">
            <Calendar className="size-3.5" />
            {formatViewingDate(showing.scheduled_at)} · {formatViewingTime(showing.scheduled_at)}
          </span>
        )}
      </div>

      {/* Reschedule via call center (expired only) */}
      {expired && rescheduleChannels.length > 0 && (
        <div className="space-y-3 rounded-2xl border border-border bg-card p-5">
          <div>
            <p className="text-sm font-semibold">{t('detail.rescheduleTitle')}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('detail.rescheduleBody')}</p>
          </div>
          <div className="flex gap-2">
            {rescheduleChannels.map((c) => (
              <a
                key={c.key}
                href={c.href}
                target={c.key === 'call' ? undefined : '_blank'}
                rel="noopener noreferrer"
                className="flex min-h-11 flex-1 flex-col items-center gap-1.5 rounded-lg border border-border py-3 text-xs font-semibold outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <c.icon className="size-5 text-brand-text" />
                {c.label}
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Stage stepper (hidden for cancelled / expired) */}
      {!cancelled && !expired && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <StageStepper current={showing.status} />
        </div>
      )}

      {/* Listing summary */}
      <Link
        href={`/listings/${showing.listing.id}`}
        className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3 outline-none transition-shadow hover:shadow-md focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <div className="relative size-16 shrink-0 overflow-hidden rounded-xl bg-muted">
          {showing.listing.cover_image ? (
            <Image
              src={showing.listing.cover_image}
              alt={showing.listing.title}
              fill
              sizes="64px"
              className="object-cover"
              unoptimized={shouldBypassOptimizer(showing.listing.cover_image)}
            />
          ) : (
            <div className="grid h-full place-items-center text-muted-foreground">
              <MapPin className="size-5" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{showing.listing.title}</p>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" />
            <span className="truncate">
              {showing.listing.subcity}, {showing.listing.city}
            </span>
          </p>
          <p className="mt-0.5 text-xs font-bold text-brand-text">
            {formatEtb(showing.listing.price, priceUnitForPurpose(showing.listing.purpose))} · {purposeLabel}
          </p>
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>

      {/* Viewing details */}
      <div className="rounded-2xl border border-border bg-card px-4">
        <DetailRow icon={Calendar} label={t('detail.date')} value={formatViewingDate(showing.scheduled_at)} />
        <div className="h-px bg-border" />
        <DetailRow icon={Clock} label={t('detail.time')} value={formatViewingTime(showing.scheduled_at)} />
        <div className="h-px bg-border" />
        <DetailRow icon={Tag} label={t('detail.type')} value={t('detail.propertyViewing')} />
        {showing.advisor && (
          <>
            <div className="h-px bg-border" />
            <DetailRow icon={Headset} label={t('detail.advisor')} value={showing.advisor.name} />
          </>
        )}
        {/* The person who will walk you through it — often the advisor, but a cover
            advisor or a field representative can run the visit instead. */}
        {showing.executor_name && showing.executor_name !== showing.advisor?.name && (
          <>
            <div className="h-px bg-border" />
            <DetailRow icon={UserCheck} label={t('detail.ledBy')} value={showing.executor_name} />
          </>
        )}
      </div>

      {/* Actions */}
      <div className="space-y-3">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Link
          href={`/listings/${showing.listing.id}`}
          className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'w-full')}
        >
          {t('detail.viewListing')}
        </Link>
        {canCancel && (
          <Button
            variant="outline"
            size="lg"
            className="w-full border-danger/40 text-danger-text hover:bg-danger/10"
            disabled={cancelling}
            onClick={handleCancel}
          >
            {cancelling ? t('detail.cancelling') : t('detail.cancelViewing')}
          </Button>
        )}
        {showing.advisor?.phone && (
          <a
            href={`tel:${showing.advisor.phone}`}
            className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'w-full gap-2')}
          >
            <Phone className="size-4" /> {t('detail.callAdvisor', { name: showing.advisor.name.trim().split(/\s+/)[0] })}
          </a>
        )}
        {channels.callCenterPhone && (
          <a
            href={`tel:${channels.callCenterPhone}`}
            className="flex items-center justify-center gap-1.5 rounded-sm py-2 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Phone className="size-3.5" /> {t('detail.needHelp')}
          </a>
        )}
      </div>
    </div>
  );
}
