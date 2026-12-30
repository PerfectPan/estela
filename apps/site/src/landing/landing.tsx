import { JsonLd, landingJsonLd } from "@/lib/json-ld.tsx";
import { LandingPage } from "./landing-page.tsx";

export const Landing = () => (
  <div>
    <JsonLd data={landingJsonLd()} />
    <LandingPage locale="en" />
    <LandingPage locale="zh-CN" />
  </div>
);
