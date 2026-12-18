import { expect, it } from "vitest";
import { readAtMost } from "../src/body.ts";

const inParts = (...parts: string[]) =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const part of parts) c.enqueue(Buffer.from(part));
        c.close();
      },
    }),
  );

it.each([
  ["of one part", inParts("abcd"), "abcd"],
  ["of more parts, in order", inParts("a", "bc", "d"), "abcd"],
  ["over the limit in its first part", inParts("abcde"), undefined],
  ["over the limit only in its last part", inParts("ab", "cd", "e"), undefined],
  ["with an empty body", new Response(""), ""],
  ["with no body", new Response(null), ""],
])("reads at most 4 bytes of an answer %s", async (_, answer, text) => {
  expect((await readAtMost(answer, 4))?.toString()).toBe(text);
});
