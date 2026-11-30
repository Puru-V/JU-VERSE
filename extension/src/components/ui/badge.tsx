import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-[#EA3D12] bg-[#EA3D12] text-white font-semibold',
        secondary: 'border-[#D8CBBE] bg-[#F3E8DC] text-[#4C443D]',
        accent: 'border-[#0B5E42]/30 bg-[#E4F2EC] text-[#0B5E42] font-semibold',
        success: 'border-[#0B5E42]/35 bg-[#E4F2EC] text-[#084D36] font-semibold',
        warning: 'border-[#C5946F]/60 bg-[#FDF3E3] text-[#7A4A18] font-semibold',
        destructive: 'border-[#EA3D12]/45 bg-[#FDECE7] text-[#B32808] font-semibold',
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
