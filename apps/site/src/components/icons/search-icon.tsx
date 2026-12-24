import { Icon, type IconProps } from "./icon.tsx";

/* jscpd:ignore-start -- apps/site imports no workspace code by design; this SVG icon path stays duplicated from apps/web/src/components/icon.tsx. */
export const SearchIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M15.8 15.8 L20 20" />
  </Icon>
);
/* jscpd:ignore-end */
