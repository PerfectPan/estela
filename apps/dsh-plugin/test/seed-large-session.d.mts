export interface SeedLargeSessionOptions {
  home: string
  cwd: string
  targetBytes: number
  title?: string
  longestOutputBytes?: number
}

export interface SeededLargeSession {
  id: string
  logPath: string
  sessionDir: string
  compressedBytes: number
  decompressedBytes: number
  eventCount: number
  turns: number
  longOutputs: number
  longest: { callId: string; length: number; tailMarker: string }
  lastSeq: number
  lastTurn: number
}

export function seedLargeSession(options: SeedLargeSessionOptions): SeededLargeSession
