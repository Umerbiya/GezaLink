import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function BackButton({ href, label = 'Back', className }: { href: string; label?: string; className?: string }) {
  return (
    <Link href={href}>
      <Button
        variant="outline"
        size="sm"
        className={cn('rounded-full border-border pl-2.5 pr-3.5 text-muted-foreground hover:text-foreground', className)}
      >
        <ArrowLeft className="h-3.5 w-3.5" /> {label}
      </Button>
    </Link>
  );
}
