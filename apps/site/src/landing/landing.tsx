import { LandingPage } from "./landing-page.tsx";

export const Landing = () => (
  <div className="grid">
    <LandingPage locale="en" />
    <LandingPage locale="zh-CN" />
  </div>
);
