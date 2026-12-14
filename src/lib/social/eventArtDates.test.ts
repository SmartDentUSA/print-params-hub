import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventArtDateFilter, eventArtToday } from './eventArtDates';

test('o dia das artes segue Brasília mesmo depois da meia-noite UTC', () => {
  assert.equal(eventArtToday(new Date('2026-12-15T02:59:59Z')), '2026-12-14');
  assert.equal(eventArtToday(new Date('2026-12-15T03:00:00Z')), '2026-12-15');
});

// Evaluate the actual filter sent to PostgREST, not a separate date predicate.
function matches(start: string | null, end: string | null) {
  const filter = eventArtDateFilter('2026-12-14');
  const match = /^end_date\.gte\.(\d{4}-\d{2}-\d{2}),and\(end_date\.is\.null,start_date\.gte\.(\d{4}-\d{2}-\d{2})\)$/.exec(filter);
  assert.ok(match, 'filtro deve comparar o encerramento ou o início somente sem encerramento');
  return end !== null ? end >= match[1] : start !== null && start >= match[2];
}

test('inclui eventos futuros', () => assert.equal(matches('2027-01-27', '2027-01-30'), true));
test('inclui eventos em andamento', () => assert.equal(matches('2026-12-12', '2026-12-16'), true));
test('exclui eventos encerrados como o CIPRO', () => assert.equal(matches('2026-09-17', '2026-09-19'), false));
test('inclui evento até o dia de encerramento', () => assert.equal(matches('2026-12-12', '2026-12-14'), true));
test('sem encerramento usa o início, incluindo hoje', () => {
  assert.equal(matches('2026-12-14', null), true);
  assert.equal(matches('2026-12-15', null), true);
  assert.equal(matches('2026-12-13', null), false);
});
test('exclui evento sem nenhuma data', () => assert.equal(matches(null, null), false));