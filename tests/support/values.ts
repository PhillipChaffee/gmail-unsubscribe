/**
 * Fails the test with a readable message where a value it goes on to use is missing.
 *
 * @param value - From an index, a match or a header, so possibly absent.
 * @param what - Names the value in the failure.
 * @returns The same value, known to be there.
 */
export function present<T>(value: T, what: string): NonNullable<T> {
  if (value === undefined || value === null) throw new Error(`missing ${what}`);
  return value;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

/**
 * Lets a test hold a call open and settle it at a chosen moment.
 *
 * @returns A pending promise with its own resolve and reject.
 */
export function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
