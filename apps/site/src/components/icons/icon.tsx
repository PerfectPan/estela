import type { ReactNode } from "react";

export type IconProps = { readonly size?: number; readonly className?: string };

export function Icon({
  size = 16,
  className,
  d,
  children
}: IconProps & { readonly d?: string; readonly children?: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
      {d === undefined ? null : <path d={d} />}
    </svg>
  );
}
