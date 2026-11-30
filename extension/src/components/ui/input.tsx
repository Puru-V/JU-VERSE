import * as React from 'react';
import { cn } from '@/lib/utils';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type = 'text', ...props }, ref) => (
  <input
    type={type}
    ref={ref}
    className={cn(
      'flex h-8 w-full rounded-[6px] border border-[#44474A] bg-[#18191A] px-2.5 py-1 text-xs text-[#F4F6F8] placeholder:text-[#7E8791] focus-visible:outline-2 focus-visible:outline-[#67A3D4] focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';
