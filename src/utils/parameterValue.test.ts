import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatParameterValue } from './parameterValue.ts';

test('preserves layer height and fractional cure time from the parameter registration', () => {
  assert.equal(formatParameterValue(0.05, 3), '0,050');
  assert.equal(formatParameterValue(2.5), '2,50');
});

test('keeps fractional digits beyond the minimum instead of rounding', () => {
  assert.equal(formatParameterValue('0.01234', 3), '0,01234');
  assert.equal(formatParameterValue(99.95, 1), '99,95');
});

test('distinguishes an actual zero waiting time from a missing value', () => {
  assert.equal(formatParameterValue(0), '0,00');
  assert.equal(formatParameterValue(null), '—');
  assert.equal(formatParameterValue(''), '—');
});