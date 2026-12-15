import { describe, it, expect } from 'vite-plus/test';
import yargs from 'yargs';
import {
  parseReadOnlyValue,
  readOnlyCliOption,
  readOnlyMcpPath,
} from './readOnly.js';

describe('parseReadOnlyValue', () => {
  it.each(['true', 'TRUE', '1', 'yes', 'on', 'readonly', ' true '])(
    'reads %j as true',
    (value) => {
      expect(parseReadOnlyValue(value)).toBe(true);
    }
  );

  it.each([
    '',
    'false',
    'FALSE',
    '0',
    'no',
    'off',
    'n',
    'f',
    ' Off ',
    null,
    undefined,
  ])('reads %j as false', (value) => {
    expect(parseReadOnlyValue(value)).toBe(false);
  });
});

describe('readOnlyMcpPath', () => {
  it.each([
    ['/mcp', '/mcp/readonly'],
    ['/mcp/', '/mcp/readonly'],
    ['/', '/readonly'],
  ])('serves %j read-only at %j', (mcpPath, expected) => {
    expect(readOnlyMcpPath(mcpPath)).toBe(expected);
  });
});

describe('readOnlyCliOption', () => {
  const parse = (args: string[]) =>
    yargs(args).option('read-only', readOnlyCliOption).parseSync().readOnly;

  it.each([
    [['--read-only']],
    [['--read-only', '--transport', 'http']],
    [['--read-only=true']],
    [['--read-only=TRUE']],
    [['--read-only=1']],
    [['--read-only=yes']],
    [['--readonly']],
    [['--readonly=true']],
    [['--read-only', '--read-only']],
    [['--read-only', '--no-read-only']],
    [['--read-only=false', '--read-only=true']],
    [['--readonly', '--read-only=false']],
  ])('turns read-only on for %j', (args) => {
    expect(parse(args)).toBe(true);
  });

  it.each([
    [['--read-only=false']],
    [['--read-only=0']],
    [['--read-only', 'false']],
    [['--no-read-only']],
    [['--readonly=false']],
    [['--no-readonly']],
    [['--read-only=false', '--read-only=0']],
  ])('turns read-only off for %j', (args) => {
    expect(parse(args)).toBe(false);
  });

  // Left undefined so that `READ_ONLY` can supply the value.
  it('leaves the value unset when the flag is absent', () => {
    expect(parse([])).toBeUndefined();
  });
});
