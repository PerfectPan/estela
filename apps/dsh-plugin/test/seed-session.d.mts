export type SeededSession = { id: string; logPath: string; lastSeq: number; lastTurn: number };
export type SeededLargeSession = SeededSession & { longest: { callId: string; length: number; tailMarker: string } };
export function seedSession(o: {
  home: string;
  cwd: string;
  title?: string;
  userText?: string;
  repeats?: number;
  fixturePath?: string;
}): SeededSession;
export function seedLargeSession(o: {
  home: string;
  cwd: string;
  targetBytes: number;
  title?: string;
}): SeededLargeSession;
export function appendTurnFrame(logPath: string, o: { startSeq: number; turn: number; userText: string }): void;
