import { Icon, type IconProps } from "./icon.tsx";

/* jscpd:ignore-start -- apps/site imports no workspace code by design; this SVG icon path stays duplicated from apps/web/src/components/icon.tsx. */
export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 12.5 L10 17.5 L19 7" />
  </Icon>
);
/* jscpd:ignore-end */
