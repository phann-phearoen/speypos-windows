import { cn } from '@/lib/utils';

interface LogoProps {
  variant?: 'full' | 'compact' | 'monomark' | 'text';
  size?: 'sm' | 'md' | 'lg';
  inverted?: boolean;
  className?: string;
}

const sizeMap = {
  sm: { icon: 28, text: 'text-sm', gap: 'gap-2' },
  md: { icon: 36, text: 'text-lg', gap: 'gap-3' },
  lg: { icon: 52, text: 'text-2xl', gap: 'gap-4' },
};

function Monomark({ size, label = false }: { size: number; label?: boolean }) {
  return (
    <img
      src="/favicon.svg"
      alt={label ? 'Ryong POS' : ''}
      width={size}
      height={size}
      className="shrink-0 rounded-lg"
    />
  );
}

export function Logo({ variant = 'full', size = 'md', inverted = false, className }: LogoProps) {
  const dimensions = sizeMap[size];

  if (variant === 'text') {
    return (
      <span
        className={cn(
          'font-mono font-medium tracking-widest uppercase',
          dimensions.text,
          inverted ? 'text-pos-header-foreground' : 'text-foreground',
          className
        )}
      >
        RYONG POS
      </span>
    );
  }

  if (variant === 'monomark') {
    return (
      <div className={cn('flex items-center justify-center', className)}>
        <Monomark size={dimensions.icon} label />
      </div>
    );
  }

  if (variant === 'compact') {
    return (
      <div className={cn('flex items-center', dimensions.gap, className)}>
        <Monomark size={dimensions.icon} />
        <span
          className={cn(
            'font-semibold tracking-tight',
            dimensions.text,
            inverted ? 'text-pos-header-foreground' : 'text-foreground'
          )}
        >
          Ryong POS
        </span>
      </div>
    );
  }

  return (
    <div className={cn('flex items-center', dimensions.gap, className)}>
      <Monomark size={dimensions.icon} />
      <span
        className={cn(
          'font-semibold tracking-tight',
          dimensions.text,
          inverted ? 'text-pos-header-foreground' : 'text-foreground'
        )}
      >
        Ryong POS
      </span>
    </div>
  );
}
