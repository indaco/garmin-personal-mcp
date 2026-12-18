/** The body of an answer, or undefined when it has more than `max` bytes: the download then stops. */
export async function readAtMost(
  r: Response,
  max: number,
): Promise<Buffer<ArrayBuffer> | undefined> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of r.body ?? []) {
    size += part.byteLength;
    if (size > max) return undefined;
    parts.push(part);
  }
  return Buffer.concat(parts);
}
