export type SessionFs = {
  stat: (
    path: string,
    options?: { followSymlinks?: boolean }
  ) => Promise<{ kind: string; size: number; mtimeMs: number } | undefined>;
  read: (path: string, range?: { start: number; end?: number }) => AsyncIterable<Uint8Array>;
};

export async function readRange(
  fs: SessionFs,
  path: string,
  range?: { start: number; end?: number }
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of fs.read(path, range)) {
    chunks.push(chunk);
    length += chunk.byteLength;
  }
  const out = new Uint8Array(length);
  for (let at = 0, i = 0; i < chunks.length; i++) {
    out.set(chunks[i]!, at);
    at += chunks[i]!.byteLength;
  }
  return out;
}

export async function isCanonicalTraceFile(path: string, fs: SessionFs): Promise<boolean> {
  const info = await fs.stat(path, { followSymlinks: true });
  if (!info || info.kind !== "file") {
    return false;
  }
  const head = new TextDecoder().decode(await readRange(fs, path, { start: 0, end: Math.min(info.size, 4096) }));
  return /"schema"\s*:\s*"estela"/.test(head.slice(0, 2000));
}
