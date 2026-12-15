import type { Options } from 'yargs';

// Parsed as github-mcp-server parses X-MCP-Readonly: anything but a recognised
// false value is true, so a typo turns read-only on rather than off.
const FALSE_VALUES = ['', 'false', '0', 'no', 'off', 'n', 'f'];

export const parseReadOnlyValue = (value: string | null | undefined): boolean =>
  !FALSE_VALUES.includes((value ?? '').trim().toLowerCase());

const parseCliValue = (value: string | boolean): boolean =>
  typeof value === 'boolean'
    ? value
    : value === '' || parseReadOnlyValue(value);

// A string, not a boolean: yargs reads a boolean's `--read-only=1` as false. No
// `default` either, or a bare `--read-only` would take it instead of ''.
export const readOnlyCliOption = {
  type: 'string',
  // yargs ignores unknown flags, so a `--readonly` would otherwise start a
  // server that writes.
  alias: 'readonly',
  describe: 'Register only read-only tools (defaults to READ_ONLY)',
  // A repeated flag arrives as an array; any occurrence asking for read-only wins.
  coerce: (value: string | boolean | (string | boolean)[]): boolean =>
    [value].flat().some(parseCliValue),
} as const satisfies Options;
