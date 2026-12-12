import type { SessionContentHit } from '@rivus/estela-rpc'
import { escapeBidi } from '@/lib/preview.ts'

export function ContentMatch(props: { hit: SessionContentHit }) {
  return (
    <bdi>
      {escapeBidi(props.hit.before)}
      <mark class="rounded-sm bg-foreground px-0.5 text-background">{escapeBidi(props.hit.match)}</mark>
      {escapeBidi(props.hit.after)}
    </bdi>
  )
}
