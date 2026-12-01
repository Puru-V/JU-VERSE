import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-[5px] border px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-[#E86F12] bg-[#E86F12] text-white font-semibold',
        secondary: 'border-[#D8DFE9] bg-[#EEF2F7] text-[#334155]',
        accent: 'border-[#0D2B4E]/25 bg-[#E6EDF6] text-[#0D2B4E] font-semibold',
        success: 'border-[#B7E1CD] bg-[#E7F5EE] text-[#0F6B43] font-semibold',
        warning: 'border-[#F7C99B] bg-[#FFF4E8] text-[#B45309] font-semibold',
        destructive: 'border-[#FCA5A5] bg-[#FEF2F2] text-[#B91C1C] font-semibold',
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
