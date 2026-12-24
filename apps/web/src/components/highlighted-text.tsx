import { createMemo } from "solid-js";
import { escapeBidi } from "@/lib/event-text.ts";

/** Why: one mark per text keeps even a single-letter search in a large output bounded. */
export function HighlightedText(props: { text: string; pattern?: RegExp; fieldStart?: number }) {
  const match = createMemo(() => {
    const start = props.fieldStart ?? 0;
    const found = props.pattern?.exec(props.text.slice(start));
    return found && { index: start + found.index, text: found[0] };
  });
  return (
    <>
      {(() => {
        const f = match();
        if (!f) {
          return escapeBidi(props.text);
        }
        return (
          <>
            {escapeBidi(props.text.slice(0, f.index))}
            <mark class="rounded-sm bg-foreground text-background">{escapeBidi(f.text)}</mark>
            {escapeBidi(props.text.slice(f.index + f.text.length))}
          </>
        );
      })()}
    </>
  );
}
