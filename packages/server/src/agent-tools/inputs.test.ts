import { describe, expect, it } from 'vite-plus/test'
import {
  diffContextInput,
  getEventInput,
  inputJsonSchema,
  listEventsInput,
  listSessionsInput,
  parseToolInput,
  sessionCostInput,
} from './inputs.ts'

describe('tool inputs', () => {
  it('advertises named properties with their bounds and no positional args', () => {
    const schema = inputJsonSchema(getEventInput)
    expect(schema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['eventId'],
      properties: { maxChars: { type: 'integer', minimum: 256, maximum: 20000 } },
    })
    expect(Object.keys(schema.properties as object)).toEqual(['traceId', 'eventId', 'maxChars', 'original'])
    expect(schema).not.toHaveProperty('$schema')

    expect(inputJsonSchema(listEventsInput)).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: {
        offset: { type: 'integer', minimum: 0 },
        turn: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
    })
    expect(Object.keys(inputJsonSchema(listEventsInput).properties as object)).toEqual([
      'traceId',
      'turn',
      'request',
      'lane',
      'kind',
      'offset',
      'limit',
    ])

    expect(inputJsonSchema(diffContextInput)).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['beforeEventId', 'afterEventId'],
    })
    expect(Object.keys(inputJsonSchema(diffContextInput).properties as object)).toEqual([
      'traceId',
      'beforeEventId',
      'afterEventId',
    ])

    expect(inputJsonSchema(sessionCostInput)).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: { groupBy: { enum: ['summary', 'turn', 'request'] } },
    })
    expect(Object.keys(inputJsonSchema(sessionCostInput).properties as object)).toEqual([
      'traceId',
      'groupBy',
      'lane',
      'turn',
      'offset',
      'limit',
    ])
  })

  it('names the tool and the field in an error', () => {
    for (const since of ['yesterday', '2026-11-01T09:30:00']) {
      expect(() => parseToolInput('t', listSessionsInput, { since })).toThrow('t: since: expected an ISO 8601 date')
    }
    expect(parseToolInput('t', listSessionsInput, { until: '2026-11-01T09:30:00+08:00' })).toEqual({
      until: '2026-11-01T09:30:00+08:00',
    })
    expect(() => parseToolInput('t', getEventInput, {})).toThrow('t: eventId: expected a non-empty event id string')
    expect(parseToolInput('t', listSessionsInput, undefined)).toEqual({})
    expect(() => parseToolInput('t', listEventsInput, { kind: 'bogus' })).toThrow('t: kind: expected one of user')
    expect(() => parseToolInput('t', diffContextInput, { beforeEventId: 'a' })).toThrow(
      't: afterEventId: expected a non-empty event id string',
    )
    expect(() => parseToolInput('t', sessionCostInput, { groupBy: 'lane' })).toThrow(
      't: groupBy: expected one of summary, turn, request',
    )
    expect(parseToolInput('t', listEventsInput, { offset: 100_200, turn: 100_200 })).toEqual({
      offset: 100_200,
      turn: 100_200,
    })
    expect(parseToolInput('t', sessionCostInput, { offset: 100_200 })).toEqual({ offset: 100_200 })
    expect(() => parseToolInput('t', listEventsInput, { offset: -1 })).toThrow(
      't: offset: expected a non-negative integer',
    )
    expect(() => parseToolInput('t', sessionCostInput, { offset: 1.5 })).toThrow(
      't: offset: expected a non-negative integer',
    )
  })
})
