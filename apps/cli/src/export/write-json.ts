import type { HomeRedaction } from '@rivus/estela-server'
import { isPlainObject } from 'es-toolkit/predicate'

/** What the pieces go to: a `FileHandle`, or what a test records. A piece is written whole, from the current position. */
export interface JsonTarget {
  writeFile(text: string, encoding: 'utf8'): Promise<void>
}

/** Pieces are joined into writes of about this many characters: few system calls on a large file, and little held back. */
const CHUNK_CHARS = 1024 * 1024

export interface JsonWriteOptions {
  /** The redaction of every string, object keys included, as the server's; `undefined` writes the recorded text. */
  redaction: HomeRedaction | undefined
  /** A write reaches about this many characters. The default suits a file; a small one shows the pieces in a test. */
  chunkChars?: number
}

/**
 * A nested container, handed through the redaction of the object that holds it: as a class instance it is no plain
 * object, so the redaction passes it by and it stays beside its redacted key.
 */
class Held {
  // Not a parameter property: `bin.mjs` loads the source through Node's type stripping, which supports none.
  readonly value: unknown

  constructor(value: unknown) {
    this.value = value
  }
}

/** An object property to write: a container to walk into, or a leaf that is already text. */
type Property = { key: string; container: unknown } | { key: string; text: string }

const isContainer = (value: unknown): boolean => Array.isArray(value) || isPlainObject(value)

const indent = (depth: number): string => '  '.repeat(depth)

// Why: the library types the result `string`, but for `undefined`, a function, or a symbol the call returns `undefined`.
function stringify(value: unknown): string | undefined {
  return JSON.stringify(value)
}

/** The property for one entry, or none when `JSON.stringify` leaves the value out. */
function propertyOf(key: string, field: unknown): Property[] {
  if (isContainer(field)) {
    return [{ key, container: field }]
  }
  const text = stringify(field)
  return text === undefined ? [] : [{ key, text }]
}

class JsonWriter {
  private readonly target: JsonTarget
  private readonly redaction: HomeRedaction | undefined
  private readonly chunkChars: number
  private pending: string[] = []
  private pendingChars = 0

  constructor(target: JsonTarget, redaction: HomeRedaction | undefined, chunkChars: number) {
    this.target = target
    this.redaction = redaction
    this.chunkChars = chunkChars
  }

  /** `value` `depth` levels below the root: a container one piece at a time, anything else as `JSON.stringify` writes it. */
  async value(value: unknown, depth: number): Promise<void> {
    if (Array.isArray(value)) {
      await this.array(value, depth)
    } else if (isPlainObject(value)) {
      await this.object(value, depth)
    } else {
      // `undefined`, a function, and a symbol read as `null` here, as they do in an array.
      await this.piece(stringify(this.leaf(value)) ?? 'null')
    }
  }

  /** A value outside an object's own redaction, as a string of an array: redacted as the whole-value redaction leaves it. */
  private leaf(value: unknown): unknown {
    return typeof value === 'string' && this.redaction !== undefined ? this.redaction.text(value) : value
  }

  /** What is queued, as one write. */
  async flush(): Promise<void> {
    if (this.pending.length === 0) {
      return
    }
    const text = this.pending.join('')
    this.pending = []
    this.pendingChars = 0
    await this.target.writeFile(text, 'utf8')
  }

  /** Queues `text`; a piece at or over the chunk size is written on its own, after what was queued. */
  private async piece(text: string): Promise<void> {
    if (text.length >= this.chunkChars) {
      await this.flush()
      await this.target.writeFile(text, 'utf8')
      return
    }
    this.pending.push(text)
    this.pendingChars += text.length
    if (this.pendingChars >= this.chunkChars) {
      await this.flush()
    }
  }

  private async array(items: unknown[], depth: number): Promise<void> {
    await this.piece('[')
    if (items.length === 0) {
      await this.piece(']')
      return
    }
    for (const [index, item] of items.entries()) {
      await this.piece(`${index === 0 ? '\n' : ',\n'}${indent(depth + 1)}`)
      await this.value(item, depth + 1)
    }
    await this.piece(`\n${indent(depth)}]`)
  }

  private async object(value: object, depth: number): Promise<void> {
    const properties = this.properties(value)
    await this.piece('{')
    for (const [index, property] of properties.entries()) {
      await this.piece(`${index === 0 ? '\n' : ',\n'}${indent(depth + 1)}${JSON.stringify(property.key)}: `)
      if ('container' in property) {
        await this.value(property.container, depth + 1)
      } else {
        await this.piece(property.text)
      }
    }
    await this.piece(properties.length === 0 ? '}' : `\n${indent(depth)}}`)
  }

  /**
   * The properties `JSON.stringify` writes of this object, as its whole-value redaction leaves them: keys and leaf
   * values redacted, each still beside its own container.
   */
  private properties(value: object): Property[] {
    const entries: [string, unknown][] = Object.entries(value)
    if (this.redaction === undefined) {
      return entries.flatMap(([key, field]) => propertyOf(key, field))
    }
    const own = Object.fromEntries(entries.map(([key, field]) => [key, isContainer(field) ? new Held(field) : field]))
    return Object.entries(this.redaction.value(own)).flatMap(([key, field]) =>
      propertyOf(key, field instanceof Held ? field.value : field),
    )
  }
}

/**
 * Writes `value` to `target` as `JSON.stringify(value, null, 2)` writes it, with every string and object key redacted
 * when `options.redaction` is given: the same text as redacting the whole value and stringifying it once, made and
 * written piece by piece. No string as long as the document exists, so a document past V8's string limit can be
 * written, and the redacted tree is never held whole: each object is redacted alone, its containers held out; each
 * string of an array is redacted on its own; and the walk below is this writer's. The redaction keeps no state
 * between objects (keys that redact to one text are told apart within their own object only), so piece by piece is
 * the same as whole.
 *
 * `value` is JSON-like, as the export projections build it: arrays, plain objects, and primitives. Any other object
 * is written as `JSON.stringify` writes it on its own, without indentation.
 */
export async function writeJson(target: JsonTarget, value: unknown, options: JsonWriteOptions): Promise<void> {
  const writer = new JsonWriter(target, options.redaction, options.chunkChars ?? CHUNK_CHARS)
  await writer.value(value, 0)
  await writer.flush()
}
