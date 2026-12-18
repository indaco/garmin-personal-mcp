import { RateLimiterMemory } from "rate-limiter-flexible";

/** At most `points` calls in a minute, for everyone together: behind a proxy there is no address to trust. */
export function limiter(points: number): () => Promise<boolean> {
  const limit = new RateLimiterMemory({ points, duration: 60 });
  return () =>
    limit.consume("all").then(
      () => true,
      () => false,
    );
}

/**
 * The type, the code and the place of an error. Its text is not here: it can quote a part of a question or
 * of the Garmin data, as the text of a JSON error does.
 */
export function reason(e: unknown): string {
  if (!(e instanceof Error)) return "not an error object";
  const { name, code, stack = "" } = e as NodeJS.ErrnoException;
  // the file and the line only: the folder can have the name of the user
  const places = [...stack.matchAll(/^ +at .*?([\w.-]+:\d+:\d+)\)?$/gm)].map((m) => m[1]);
  return [name, code, ...places.slice(0, 3)].filter(Boolean).join(" ");
}

/** From here, only `log` can print: not a library, and not an error that stops the server. `log` must keep its own `write`. */
export function guardOutput(log: (line: string) => void): void {
  const allowed = limiter(60);
  const report = (e: unknown) =>
    void allowed().then((ok) => ok && log(`a library reported: ${reason(e)}`));
  console.warn = console.error = report;
  console.debug = console.info = console.log = () => {};
  // the debug lines of the login library do not use the console
  process.stdout.write = process.stderr.write = () => true;
  // a log that nobody reads any more must not stop the server
  process.stderr.on("error", () => {});
  process.once("uncaughtException", (e) => {
    log(`stopped: ${reason(e)}`);
    process.exit(1);
  });
}
