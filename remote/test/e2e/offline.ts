// Loaded into the server with --import: the client documents come from the test, and no other address
// than the fake Garmin on this machine can be reached.
import { documentAt } from "../assistant.ts";

const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("http://127.0.0.1:")) return real(input, init);
  return documentAt(url);
};
