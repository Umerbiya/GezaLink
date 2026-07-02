import { getPublicSubCities } from '@kiraylink/api/public/search';
import { SubmitListingWizard } from '@/src/components/submit/submit-wizard';

export const metadata = {
  title: 'List Your Property',
  description: 'List your property on KirayLink and reach thousands of verified renters and buyers.',
};

export default async function SubmitListingPage() {
  const subCities = await getPublicSubCities();
  return <SubmitListingWizard subCities={subCities} />;
}
