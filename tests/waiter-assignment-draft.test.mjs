import test from 'node:test';
import assert from 'node:assert/strict';
import { updateAssignments, historyStart } from '../src/lib/waiter-assignment-draft.ts';

const names = new Map([[1, 'Table 1'], [2, 'Table 2']]);
const at = '2026-12-19T12:00:00.000Z';

test('supports multiple tables and multiple waiters without duplicates', () => {
  const first = updateAssignments([], 'a', [1, 2, 2], 'A', names, at);
  const second = updateAssignments(first.assignments, 'b', [1], 'B', names, at);
  assert.equal(second.assignments.length, 3);
  assert.equal(second.assignments.filter(a => a.tableId === 1).length, 2);
});

test('reassignment records additions and removals independently of current assignments', () => {
  const first = updateAssignments([], 'a', [1], 'A', names, at);
  const next = updateAssignments(first.assignments, 'a', [2], 'A', names, at);
  assert.deepEqual(next.events.map(e => e.action), ['Removed', 'Assigned']);
  assert.deepEqual(next.assignments, [{ waiterId: 'a', tableId: 2 }]);
  assert.equal(next.events.filter(e => e.action !== 'Removed').length, 1);
});

test('history periods include calendar month clamping and all history', () => {
  const now = new Date(2026, 4, 31, 12);
  for (const period of ['7', '30', '3', '6', '12']) assert.ok(historyStart(period, now) < now);
  assert.equal(historyStart('3', now).getDate(), 28);
  assert.equal(historyStart('all', now), null);
});
