import { describe, it, expect } from 'vite-plus/test';
import yargs from 'yargs';
import { parseReadOnlyValue, readOnlyCliOption } from './readOnly.js';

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
  ])('turns read-only on for %j', (args) => {
    expect(parse(args)).toBe(true);
  });

  it.each([
    [['--read-only=false']],
    [['--read-only=0']],
    [['--read-only', 'false']],
    [['--no-read-only']],
  ])('turns read-only off for %j', (args) => {
    expect(parse(args)).toBe(false);
  });

  // Left undefined so that `READ_ONLY` can supply the value.
  it('leaves the value unset when the flag is absent', () => {
    expect(parse([])).toBeUndefined();
  });
});
