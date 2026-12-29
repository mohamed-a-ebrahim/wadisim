// Errors and field checks for reading a site package.
//
// Every failure names the field it is about, so a broken package says what is
// wrong with it: "site package: site.json: terrain.nx: must be a positive integer".

export class SitePackageError extends Error {
  /** The field the failure is about, with the file it is in. */
  readonly field: string;

  constructor(field: string, problem: string) {
    super(`site package: ${field}: ${problem}`);
    this.name = 'SitePackageError';
    this.field = field;
  }
}

function describe(value: unknown): string {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'string') return `the string ${JSON.stringify(value)}`;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return `a value of type ${typeof value}`;
}

/** Parses the text of a JSON file of the package. */
export function parseJson(text: string, file: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new SitePackageError(file, `is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
}

export function asObject(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SitePackageError(field, `must be an object, and is ${describe(value)}`);
  }
  return value as Record<string, unknown>;
}

export function asArray(value: unknown, field: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new SitePackageError(field, `must be an array, and is ${describe(value)}`);
  }
  return value as readonly unknown[];
}

export function asString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new SitePackageError(field, `must be a non-empty string, and is ${describe(value)}`);
  }
  return value;
}

export function asStringOrNull(value: unknown, field: string): string | null {
  return value === null ? null : asString(value, field);
}

export function asNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SitePackageError(field, `must be a finite number, and is ${describe(value)}`);
  }
  return value;
}

export function asNumberOrNull(value: unknown, field: string): number | null {
  return value === null ? null : asNumber(value, field);
}

/** A whole number that is at least `minimum`. */
export function asInteger(value: unknown, field: string, minimum: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum) {
    throw new SitePackageError(field, `must be a whole number of at least ${minimum}, and is ${describe(value)}`);
  }
  return value;
}

export function asBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new SitePackageError(field, `must be true or false, and is ${describe(value)}`);
  }
  return value;
}
