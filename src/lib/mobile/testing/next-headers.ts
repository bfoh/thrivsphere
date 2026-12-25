import { AsyncLocalStorage } from "node:async_hooks";

/** Stands in for next/headers. Each request runs inside `during`. */
const current = new AsyncLocalStorage<Request>();

export const during = <T>(request: Request, work: () => Promise<T>) => current.run(request, work);

export async function headers(): Promise<Headers> {
  return current.getStore()?.headers ?? new Headers();
}

export async function cookies() {
  const jar = new Map(
    ((await headers()).get("cookie") ?? "").split("; ").filter(Boolean).map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)] as const)
  );
  return { get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined), set: () => {} };
}
