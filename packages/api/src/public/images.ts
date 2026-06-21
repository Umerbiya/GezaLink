export type ImageVariant = 'thumbnail' | 'card' | 'hero' | 'og' | 'original' | 'blur';

export function getPublicImageUrl(url: string | null | undefined, variant: ImageVariant = 'original'): string {
  if (!url) return '';

  // If the URL is not a Supabase storage URL, we just return it as is.
  // We check for /storage/v1/object/public/
  if (!url.includes('/storage/v1/object/public/')) {
    return url;
  }

  // Next.js Image component handles quality and sizing on the Node.js server side.
  // However, Supabase also has image transformations.
  // Since we use Next.js <Image>, Next.js will proxy and transform it anyway.
  // But per requirements:
  // Card thumbnail: ?width=400&height=300&resize=cover&quality=75
  // Detail hero: ?width=1200&quality=85
  // OG image: ?width=1200&height=630&resize=cover
  
  const separator = url.includes('?') ? '&' : '?';
  let transformParams = '';

  switch (variant) {
    case 'thumbnail':
      transformParams = 'width=80&height=80&resize=cover&quality=60';
      break;
    case 'card':
      transformParams = 'width=400&height=300&resize=cover&quality=75';
      break;
    case 'hero':
      transformParams = 'width=1200&quality=85';
      break;
    case 'og':
      transformParams = 'width=1200&height=630&resize=cover&quality=85';
      break;
    case 'blur':
      transformParams = 'width=10&quality=10';
      break;
    case 'original':
    default:
      return url;
  }

  return `${url}${separator}${transformParams}`;
}
