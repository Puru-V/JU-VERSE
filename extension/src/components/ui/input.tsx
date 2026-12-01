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
      'flex h-8 w-full rounded-[6px] border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs text-[#111827] placeholder:text-[#94A3B8] focus-visible:outline-2 focus-visible:outline-[#E86F12] focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';
