import type { SessionContentHit } from "@rivus/estela-core";
import { escapeBidi } from "@/lib/event-text.ts";

export const contentMatch = (hit: SessionContentHit) => (
  <bdi>
    {escapeBidi(hit.before)}
    <mark class="rounded-sm bg-foreground px-0.5 text-background">{escapeBidi(hit.match)}</mark>
    {escapeBidi(hit.after)}
  </bdi>
);
