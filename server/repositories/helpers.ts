// Helper function to convert snake_case keys to camelCase
// This is needed because raw SQL queries return snake_case column names,
// but Drizzle ORM returns camelCase property names
export function snakeToCamelCase(str: string): string {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}

export function convertRowToCamelCase<T>(row: Record<string, any>): T {
  if (!row) return row;
  const result: Record<string, any> = {};
  for (const key of Object.keys(row)) {
    result[snakeToCamelCase(key)] = row[key];
  }
  return result as T;
}

export function convertRowsToCamelCase<T>(rows: Record<string, any>[]): T[] {
  return rows.map(row => convertRowToCamelCase<T>(row));
}
