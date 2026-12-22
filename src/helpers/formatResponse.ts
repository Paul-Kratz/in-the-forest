// Keep the API's ISO timestamps consistent for both server and browser callers.
function formatNested(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(formatNested);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, formatNested(child)]),
    );
  }
  return value;
}

export function formatResponse<T extends { id: string }>(row: unknown): T {
  return formatNested(row) as T;
}

export function formatResponseArray<T extends { id: string }>(rows: unknown[]): T[] {
  return rows.map(formatResponse<T>);
}
