import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatParameterValue } from './parameterValue.ts';

test('preserves layer height and fractional cure time from the parameter registration', () => {
  assert.equal(formatParameterValue(0.05), '0,05');
  assert.equal(formatParameterValue(2.5), '2,5');
  assert.equal(formatParameterValue(2), '2');
});

test('keeps fractional digits beyond the minimum instead of rounding', () => {
  assert.equal(formatParameterValue('0.01234'), '0,01234');
  assert.equal(formatParameterValue(99.95), '99,95');
});

test('distinguishes an actual zero waiting time from a missing value', () => {
  assert.equal(formatParameterValue(0), '0');
  assert.equal(formatParameterValue(null), '—');
  assert.equal(formatParameterValue(''), '—');
});