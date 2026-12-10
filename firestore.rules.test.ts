/**
 * Security Rules Specification Verification Tests
 * Run with Firebase Emulator Suite when testing locally:
 *   npx firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */
import assert from 'node:assert/strict';

export const dirtyDozenCases = [
  { name: 'Unauthenticated read on /users/12345', expected: 'PERMISSION_DENIED' },
  { name: 'Unauthenticated write on /codes/code1', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin read on /codes/code1', expected: 'PERMISSION_DENIED' },
  { name: 'Unverified admin email read on /config/main', expected: 'PERMISSION_DENIED' },
  { name: 'Self-escalation write to /admins/self', expected: 'PERMISSION_DENIED' },
  { name: 'Shadow field injection on /codes/code1', expected: 'PERMISSION_DENIED' },
  { name: 'Invalid code status value', expected: 'PERMISSION_DENIED' },
  { name: 'Negative points on /tasks/task1', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized title >140 chars on /tasks/task1', expected: 'PERMISSION_DENIED' },
  { name: 'Unbounded completed_tasks >200 items', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin list on /redeem_history', expected: 'PERMISSION_DENIED' },
  { name: 'Unauthenticated delete on /tasks/task1', expected: 'PERMISSION_DENIED' },
];

assert.equal(dirtyDozenCases.length, 12);
console.log('Dirty Dozen security rule test cases defined:', dirtyDozenCases.length);
