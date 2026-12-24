import { Icon, type IconProps } from "./icon.tsx";

/* jscpd:ignore-start -- apps/site imports no workspace code by design; this SVG icon path stays duplicated from apps/web/src/components/icon.tsx. */
export const ArrowRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 12 H19 M13 6 L19 12 L13 18" />
  </Icon>
);
/* jscpd:ignore-end */
