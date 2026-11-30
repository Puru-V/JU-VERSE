import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-[#9BC3DD]/40 bg-[#9BC3DD] text-[#0D1726] font-semibold',
        secondary: 'border-[#44474A] bg-[#2D3136] text-[#DAEBF6]',
        accent: 'border-[#67A3D4]/40 bg-[#35445A] text-[#DAEBF6]',
        success: 'border-[#4ADE80]/30 bg-[#143326] text-[#9EF0BE]',
        warning: 'border-[#FBBF24]/35 bg-[#362B16] text-[#FDE08D]',
        destructive: 'border-[#F87171]/35 bg-[#3B1B1E] text-[#FCA5A5]',
      },
    },
    defaultVariants: {
      variant: 'secondary',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
