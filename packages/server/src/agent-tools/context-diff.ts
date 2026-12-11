import type { ContextDiff, SlotDiff, SystemDiff } from '@rivus/estela-kernel'
import type { TraceIds } from '@rivus/estela-core'
import { FIELD_CHARS, put, shown, shrinkToFit, SURFACE_IDS, type CutPath, type Redaction } from './bounds.ts'

type ShownSlotDiff =
  | { name: SlotDiff['name']; change: 'unavailable'; before: SlotDiff['before']; after: SlotDiff['after'] }
  | {
      name: SlotDiff['name']
      change: 'compared'
      before: SlotDiff['before']
      after: SlotDiff['after']
      added: string[]
      addedCount: number
      removed: string[]
      removedCount: number
      unchangedCount: number
    }

type ShownToolsDiff =
  | { change: 'unavailable' }
  | { change: 'same' }
  | {
      change: 'changed'
      added?: string[]
      addedCount?: number
      removed?: string[]
      removedCount?: number
    }

interface ShownTokenDiff {
  before?: number
  after?: number
  delta?: number
}

interface ContextDiffToolResult {
  traceId: string
  lane: string
  beforeId: string
  afterId: string
  compactionIds: string[]
  compactionCount: number
  entered: string[]
  enteredCount: number
  left: string[]
  leftCount: number
  compacted: string[]
  compactedCount: number
  slots: ShownSlotDiff[]
  system: SystemDiff
  tools: ShownToolsDiff
  inputTokens: ShownTokenDiff
  truncated?: CutPath[]
}

/**
 * Formats a kernel `ContextDiff` for MCP: every id shown as the tools show it, every list bounded to its last entries
 * (starting at `SURFACE_IDS` and halved until the redacted JSON fits `RESULT_CHARS`) with exact totals, and rejections
 * turned into redacted `TypeError`s.
 */
export function diffContextResult(
  traceId: string,
  diff: ContextDiff,
  ids: TraceIds,
  redaction: Redaction,
  asked: { before: string; after: string },
): ContextDiffToolResult {
  if (diff.status === 'rejected') {
    if (diff.reason === 'event-not-found') {
      throw new TypeError(`no event ${diff.missing[0] ?? asked.before} in ${traceId}`)
    }
    throw new TypeError(
      `events ${asked.before} and ${asked.after} are on different lanes (${ids.lane(diff.lanes[0])} and ${ids.lane(diff.lanes[1])}); estela_diff_context compares two events on one lane`,
    )
  }

  const inputTokens: ShownTokenDiff = {}
  put(inputTokens, 'before', diff.inputTokens.before)
  put(inputTokens, 'after', diff.inputTokens.after)
  put(inputTokens, 'delta', diff.inputTokens.delta)

  const build = (keep: number): ContextDiffToolResult => {
    const truncated: CutPath[] = []
    const lastIds = (list: readonly string[], path: CutPath): string[] => {
      if (list.length > keep) {
        truncated.push(path)
      }
      return keep === 0 ? [] : ids.events(list.slice(Math.max(0, list.length - keep)))
    }
    const lastNames = (list: readonly string[], path: CutPath): string[] => {
      if (list.length > keep) {
        truncated.push(path)
      }
      const slice = keep === 0 ? [] : list.slice(Math.max(0, list.length - keep))
      return slice.map((name, index) => {
        const clipped = shown(name, FIELD_CHARS, redaction)
        if (clipped.cut) {
          truncated.push([...path, index])
        }
        return clipped.text
      })
    }

    let tools: ShownToolsDiff
    if (diff.tools.change === 'changed') {
      const changed: Extract<ShownToolsDiff, { change: 'changed' }> = { change: 'changed' }
      if (diff.tools.added !== undefined) {
        changed.added = lastNames(diff.tools.added, ['tools', 'added'])
        changed.addedCount = diff.tools.added.length
      }
      if (diff.tools.removed !== undefined) {
        changed.removed = lastNames(diff.tools.removed, ['tools', 'removed'])
        changed.removedCount = diff.tools.removed.length
      }
      tools = changed
    } else {
      tools = { change: diff.tools.change }
    }

    const slots: ShownSlotDiff[] = diff.slots.map((slot, index) => {
      if (slot.change === 'unavailable') {
        return { name: slot.name, change: 'unavailable', before: slot.before, after: slot.after }
      }
      return {
        name: slot.name,
        change: 'compared',
        before: slot.before,
        after: slot.after,
        added: lastIds(slot.added, ['slots', index, 'added']),
        addedCount: slot.added.length,
        removed: lastIds(slot.removed, ['slots', index, 'removed']),
        removedCount: slot.removed.length,
        unchangedCount: slot.unchanged.length,
      }
    })

    const out: ContextDiffToolResult = {
      traceId,
      lane: ids.lane(diff.lane),
      beforeId: ids.event(diff.beforeId),
      afterId: ids.event(diff.afterId),
      compactionIds: lastIds(diff.compactionIds, ['compactionIds']),
      compactionCount: diff.compactionIds.length,
      entered: lastIds(diff.entered, ['entered']),
      enteredCount: diff.entered.length,
      left: lastIds(diff.left, ['left']),
      leftCount: diff.left.length,
      compacted: lastIds(diff.compacted, ['compacted']),
      compactedCount: diff.compacted.length,
      slots,
      system: diff.system,
      tools,
      inputTokens,
    }
    if (truncated.length > 0) {
      out.truncated = truncated
    }
    return redaction.value(out)
  }

  return shrinkToFit(SURFACE_IDS, 0, build)
}
