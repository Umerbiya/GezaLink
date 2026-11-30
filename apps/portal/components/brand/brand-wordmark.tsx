/** "Gezalink" with the "link" half in the brand colour. One copy for header, drawer and footer. */
export function BrandWordmark({ className }: { className?: string }) {
  return (
    <span className={className}>
      Geza<span className="text-brand-text">link</span>
    </span>
  );
}
