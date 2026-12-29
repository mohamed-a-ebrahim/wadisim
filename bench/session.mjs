// The session whose budgets bench/limits.mjs keeps (hard rule 16).
//
// Run from the repo root:
//   node bench/session.mjs                         what the session has used and has left
//   node bench/session.mjs start NAME              a new session: 20 minutes visible, 30 hidden
//   node bench/session.mjs allow KIND MINUTES NOTE more minutes of one kind, after the owner
//                                                  agreed; the note says so

import { SESSION_FILE, allow, readSession, startSession, totals } from './limits.mjs';

const [command, ...rest] = process.argv.slice(2);

const show = (session) => {
  const sums = totals(session);
  console.log(`session "${session.name}", started ${session.startedAt}`);
  for (const [kind, sum] of Object.entries(sums)) {
    console.log(`  ${kind}: ${(sum.usedSeconds / 60).toFixed(1)} of ${(sum.budgetSeconds / 60).toFixed(0)} minutes used, ${(sum.leftSeconds / 60).toFixed(1)} left`);
  }
  for (const block of session.blocks) {
    const time = block.seconds === null ? `not closed: counted as its limit of ${block.limitMinutes} minutes` : `${block.seconds.toFixed(0)} s`;
    console.log(`  - ${block.startedAt} ${block.kind} "${block.name}": ${time}${block.stoppedAtLimit ? ', stopped at its limit' : ''}`);
  }
  for (const allowance of session.allowances) console.log(`  + ${allowance.minutes} minutes of ${allowance.kind}: ${allowance.note}`);
};

if (command === 'start') {
  if (!rest[0]) throw new Error('usage: node bench/session.mjs start NAME');
  const current = readSession();
  if (current !== null && !rest.includes('--replace')) {
    throw new Error(`a session exists ("${current.name}"); a new one forgets what it used. To do that: node bench/session.mjs start ${rest[0]} --replace`);
  }
  show(startSession(rest[0]));
} else if (command === 'allow') {
  show(allow(rest[0], Number(rest[1]), rest.slice(2).join(' ')));
} else {
  const session = readSession();
  if (session === null) console.log(`no session (${SESSION_FILE}): node bench/session.mjs start NAME`);
  else show(session);
}
