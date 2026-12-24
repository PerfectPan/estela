import { translate as t } from "@/i18n/locale.ts";
import { Btn } from "./btn.tsx";

const RELOAD_CLS = "rounded-md border border-input px-2.5 py-1 text-[12.5px] text-foreground hover:bg-accent";

/** Reloads the page: offered wherever the server connection or the session log cannot be read. */
export const Reload = () => (
  <Btn class={RELOAD_CLS} onClick={() => location.reload()}>
    {t("common.reload")}
  </Btn>
);
