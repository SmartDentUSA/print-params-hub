import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courseToday, isCurrentPublicCourse } from './publicCourseDates.ts';

test('curso cuja última data passou sai da lista', () => {
  assert.equal(isCurrentPublicCourse({ start_date: '2026-12-10', end_date: '2026-12-15' }, '2026-12-16'), false);
});
test('curso sem término usa a data inicial', () => {
  assert.equal(isCurrentPublicCourse({ start_date: '2026-12-15' }, '2026-12-16'), false);
});
test('curso em andamento ou que termina hoje permanece', () => {
  assert.equal(isCurrentPublicCourse({ start_date: '2026-12-15', end_date: '2026-12-17' }, '2026-12-16'), true);
  assert.equal(isCurrentPublicCourse({ end_date: '2026-12-16' }, '2026-12-16'), true);
});
test('curso futuro e curso sem data permanecem', () => {
  assert.equal(isCurrentPublicCourse({ start_date: '2026-12-17' }, '2026-12-16'), true);
  assert.equal(isCurrentPublicCourse({ start_date: null, end_date: null }, '2026-12-16'), true);
});
test('virada do dia considera São Paulo e não UTC', () => {
  assert.equal(courseToday(new Date('2026-12-17T01:00:00Z')), '2026-12-16');
  assert.equal(courseToday(new Date('2026-12-17T03:00:00Z')), '2026-12-17');
});