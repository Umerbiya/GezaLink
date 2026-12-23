'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { CheckCircle2, ImagePlus } from 'lucide-react';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { becomeAgencyAction, isSlugAvailableAction, updateAgencyAction, uploadAgencyImageAction } from '@Gezalink/api/modules/identity/actions';
import { Link } from '@/i18n/navigation';
import { OwnerAppCta } from '@/components/marketplace/owner-app-cta';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { errorKey } from '@/lib/lister-errors';
import { AGENCY_LANGUAGES, isValidSlug, slugify } from '@/lib/agency';

export interface AgencyValues {
  business_name: string;
  slug: string;
  about_en: string;
  about_am: string;
  office_address: string;
  sub_city_id: string;
  office_phone: string;
  website: string;
  languages: string[];
  logo_key: string | null;
  cover_key: string | null;
}

export const emptyAgency = (): AgencyValues => ({
  business_name: '', slug: '', about_en: '', about_am: '', office_address: '', sub_city_id: '', office_phone: '', website: '',
  languages: ['en', 'am'], logo_key: null, cover_key: null,
});

type Slug = 'idle' | 'checking' | 'free' | 'taken' | 'invalid';

function ImageField({ kind, value, onChange, onError }: { kind: 'logo' | 'cover'; value: string | null; onChange: (key: string | null) => void; onError: (code: string) => void }) {
  const t = useTranslations('agencyForm');
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const url = resolveMediaUrl(value);
  const upload = async (file: File) => {
    setBusy(true);
    const body = new FormData();
    body.set('file', file);
    body.set('kind', kind);
    const res = await uploadAgencyImageAction(body);
    setBusy(false);
    if (res.error) return onError(res.error.message);
    onChange(res.data.key);
  };
  return (
    <div>
      <p className="text-sm font-medium">{t(kind)}</p>
      <div className={kind === 'logo' ? 'mt-1.5 relative size-24 overflow-hidden rounded-xl border border-border bg-muted' : 'mt-1.5 relative aspect-3/1 w-full overflow-hidden rounded-xl border border-border bg-muted'}>
        {url ? <Image src={url} alt={t(kind === 'logo' ? 'logoAlt' : 'coverAlt')} fill sizes={kind === 'logo' ? '96px' : '640px'} className={kind === 'logo' ? 'object-contain' : 'object-cover'} /> : null}
      </div>
      {/* A plain input: the shared Input forces full width, which made the page scroll sideways (dec-23 ACC-05). The button below opens it. */}
      <input
        ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp" aria-label={t('chooseImage')}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="md" disabled={busy} onClick={() => input.current?.click()}>
          <ImagePlus aria-hidden /> {busy ? t('uploading') : url ? t('replaceImage') : t('chooseImage')}
        </Button>
        {value && <Button type="button" variant="ghost" size="md" onClick={() => onChange(null)}>{t('removeImage')}</Button>}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t('imageHint')}</p>
    </div>
  );
}

export function AgencyForm({ mode, initial, subCities }: { mode: 'create' | 'edit'; initial: AgencyValues; subCities: { id: string; name: string }[] }) {
  const t = useTranslations('agencyForm');
  const [v, setV] = useState<AgencyValues>(initial);
  const [slugEdited, setSlugEdited] = useState(mode === 'edit');
  const [slug, setSlug] = useState<Slug>('idle');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const set = <K extends keyof AgencyValues>(k: K, val: AgencyValues[K]) => { setV((s) => ({ ...s, [k]: val })); setSaved(false); };

  // The address follows the business name until the person types their own.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address follows the business name until the person types their own
    if (mode === 'create' && !slugEdited) setV((s) => ({ ...s, slug: slugify(s.business_name) }));
  }, [mode, slugEdited, v.business_name]);

  useEffect(() => {
    if (mode !== 'create') return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sets the availability state before the debounced lookup starts
    if (v.slug === '') { setSlug('idle'); return; }
    if (!isValidSlug(v.slug)) { setSlug('invalid'); return; }
    setSlug('checking');
    let live = true;
    const timer = setTimeout(async () => {
      const res = await isSlugAvailableAction(v.slug);
      if (live) setSlug(res.error ? 'idle' : res.data ? 'free' : 'taken');
    }, 400);
    return () => { live = false; clearTimeout(timer); };
  }, [mode, v.slug]);

  const showError = (code: string | { code?: string; message?: string }) =>
    setProblem(t(errorKey('agencyForm', typeof code === 'string' ? { message: code } : code) as never));

  const submit = async () => {
    setBusy(true);
    setProblem(null);
    const fields = {
      business_name: v.business_name, about_en: v.about_en, about_am: v.about_am, office_address: v.office_address,
      sub_city_id: v.sub_city_id || null, office_phone: v.office_phone, website: v.website, languages: v.languages,
      logo_key: v.logo_key, cover_key: v.cover_key,
    };
    if (mode === 'create') {
      const res = await becomeAgencyAction({ ...fields, slug: v.slug });
      setBusy(false);
      if (res.error) return showError(res.error);
      setCreated(res.data.slug);
    } else {
      const res = await updateAgencyAction(fields);
      setBusy(false);
      if (res.error) return showError(res.error);
      setSaved(true);
    }
  };

  if (created) {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-brand-light text-brand-text" aria-hidden><CheckCircle2 className="size-7" /></span>
          <h2 className="mt-4 text-xl font-bold">{t('created')}</h2>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Link href={`/agencies/${created}`} className={buttonVariants({ size: 'md' })}>{t('viewPage')}</Link>
            <Link href="/dashboard" className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('toDashboard')}</Link>
          </div>
        </div>
        <Alert>
          <AlertTitle>{t('licenceTitle')}</AlertTitle>
          <AlertDescription><p>{t('licenceBody')}</p><div className="mt-2"><OwnerAppCta /></div></AlertDescription>
        </Alert>
      </div>
    );
  }

  const valid = v.business_name.trim() !== '' && (mode === 'edit' || slug === 'free');
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div>
        <Label htmlFor="a-name">{t('businessName')}</Label>
        <Input id="a-name" controlSize="md" className="mt-1.5" value={v.business_name} maxLength={120} onChange={(e) => set('business_name', e.target.value)} />
      </div>

      {mode === 'create' && (
        <div>
          <Label htmlFor="a-slug">{t('slug')}</Label>
          <Input
            id="a-slug" controlSize="md" className="mt-1.5" value={v.slug} maxLength={60} autoCapitalize="none" spellCheck={false}
            aria-describedby="a-slug-hint" aria-invalid={slug === 'taken' || slug === 'invalid' ? true : undefined}
            onChange={(e) => { setSlugEdited(true); set('slug', e.target.value.toLowerCase()); }}
          />
          <p id="a-slug-hint" className="mt-1 text-xs text-muted-foreground">
            {t('slugHint')} <span className="font-medium text-foreground" dir="ltr">/agencies/{v.slug || '…'}</span>
          </p>
          <p role="status" aria-live="polite" className={slug === 'free' ? 'mt-1 text-sm text-brand-text' : slug === 'taken' || slug === 'invalid' ? 'mt-1 text-sm text-danger-text' : 'mt-1 text-sm text-muted-foreground'}>
            {slug === 'free' && t('slugFree')}{slug === 'taken' && t('slugTaken')}{slug === 'invalid' && t('slugInvalid')}{slug === 'checking' && t('slugChecking')}
          </p>
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="a-about-en">{t('aboutEn')}</Label>
          <Textarea id="a-about-en" className="mt-1.5" rows={5} maxLength={2000} value={v.about_en} onChange={(e) => set('about_en', e.target.value)} />
        </div>
        <div>
          <Label htmlFor="a-about-am">{t('aboutAm')}</Label>
          <Textarea id="a-about-am" className="mt-1.5" rows={5} maxLength={2000} value={v.about_am} onChange={(e) => set('about_am', e.target.value)} />
        </div>
      </div>
      <p className="-mt-3 text-xs text-muted-foreground">{t('aboutHint')}</p>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="a-address">{t('officeAddress')}</Label>
          <Input id="a-address" controlSize="md" className="mt-1.5" value={v.office_address} maxLength={200} onChange={(e) => set('office_address', e.target.value)} />
        </div>
        <div>
          <Label htmlFor="a-subcity">{t('subCity')}</Label>
          <Select items={[{ value: '', label: t('subCityNone') }, ...subCities.map((s) => ({ value: s.id, label: s.name }))]} value={v.sub_city_id} onValueChange={(x) => set('sub_city_id', x ?? '')}>
            <SelectTrigger id="a-subcity" size="md" className="mt-1.5 w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="">{t('subCityNone')}</SelectItem>
              {subCities.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor="a-phone">{t('officePhone')}</Label>
          <Input id="a-phone" controlSize="md" className="mt-1.5" type="tel" inputMode="tel" value={v.office_phone} onChange={(e) => set('office_phone', e.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">{t('officePhoneHint')}</p>
        </div>
        <div>
          <Label htmlFor="a-web">{t('website')}</Label>
          <Input id="a-web" controlSize="md" className="mt-1.5" type="url" inputMode="url" dir="ltr" value={v.website} maxLength={200} onChange={(e) => set('website', e.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">{t('websiteHint')}</p>
        </div>
      </div>

      <fieldset>
        <legend className="text-sm font-medium">{t('languages')}</legend>
        <ul className="mt-2 flex flex-wrap gap-2">
          {AGENCY_LANGUAGES.map((l) => (
            <li key={l}>
              <Label className="flex cursor-pointer items-center gap-2 rounded-full border border-border px-3 py-1.5 font-normal hover:bg-muted has-data-checked:border-primary has-data-checked:bg-brand-light/50">
                <Checkbox checked={v.languages.includes(l)} onCheckedChange={(c) => set('languages', c ? [...v.languages, l] : v.languages.filter((x) => x !== l))} />
                {t(`languageNames.${l}`)}
              </Label>
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="grid gap-5 sm:grid-cols-[auto_1fr]">
        <ImageField kind="logo" value={v.logo_key} onChange={(k) => set('logo_key', k)} onError={showError} />
        <ImageField kind="cover" value={v.cover_key} onChange={(k) => set('cover_key', k)} onError={showError} />
      </div>

      {problem && <Alert variant="destructive" role="alert"><AlertDescription>{problem}</AlertDescription></Alert>}
      {saved && <Alert role="status"><AlertDescription>{t('saved')}</AlertDescription></Alert>}
      <Button type="submit" size="touch" disabled={busy || !valid}>
        {mode === 'create' ? (busy ? t('creating') : t('create')) : busy ? t('saving') : t('save')}
      </Button>
    </form>
  );
}
