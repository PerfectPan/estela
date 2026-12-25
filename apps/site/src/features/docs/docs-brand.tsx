import type { ComponentProps } from "react";
import { Link } from "@tanstack/react-router";
import { SiteLogo } from "@/landing/site-logo.tsx";
import { cx } from "@/lib/cva.ts";

const BRAND_CLS = "group/brand flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.01em]";

export const DocsBrand = ({ className }: ComponentProps<"a">) => (
  <Link to="/" className={cx(BRAND_CLS, className)} activeOptions={{ exact: true }}>
    <SiteLogo />
    <span>Estela</span>
  </Link>
);
