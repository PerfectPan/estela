import { render } from "solid-js/web";
import { App } from "./app.tsx";
import { applyLocale, preferredLocale } from "./i18n/locale.ts";
import { bootLocation } from "./shell/client.ts";
import { reportTrace } from "./shell/report.ts";
import { initTheme } from "./shell/top-bar.tsx";
import "./styles.css";

initTheme();
const report = reportTrace();
applyLocale(report?.locale ?? preferredLocale());
const root = document.getElementById("app");
if (!root) {
  throw new Error("#app mount node missing from index.html");
}
void (report ? Promise.resolve() : bootLocation()).finally(() => {
  render(() => <App report={report} />, root);
});
