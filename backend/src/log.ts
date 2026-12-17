type Failure = { name?: unknown; code?: unknown; responseCode?: unknown; constraint?: unknown; stack?: unknown };
const label = (value: unknown) => /^[\w./-]{1,80}$/.test(String(value ?? '')) ? value : undefined;

// Error messages and PostgreSQL details may quote customer rows, so only fixed labels and code positions are kept.
export function logError(what: string, error?: unknown, context: Record<string, unknown> = {}) {
  const { name, code, responseCode, constraint, stack } = (error ?? {}) as Failure;
  const at = [...String(stack ?? '').matchAll(/^ {4}at .*\/src\/([\w.-]+\.ts:\d+):\d+\)?$/gm)].slice(0, 3).map(match => match[1]);
  console.error(JSON.stringify({ time: new Date().toISOString(), what, ...context,
    name: label(name), code: label(code), response: label(responseCode), constraint: label(constraint),
    at: at.length ? at : undefined }));
}
