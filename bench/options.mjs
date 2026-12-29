// The options of a script that runs for a while (direction's rule of
// 2026-11-14, from two overruns): a script refuses an option it does not know,
// and its first lines say what it runs with and how long it may take.
//
// A script declares its options once:
//   const options = readOptions(process.argv.slice(2), {
//     script: 'node experiments/x/run.mjs',
//     limitMinutes: 10,                       // what the script holds itself to; or a
//                                             // function of the values, when an option sets it
//     options: {
//       until: { value: 'SECONDS', default: '600', help: 'simulated seconds' },
//       shots: { help: 'take the screenshots' },             // a flag: no value
//     },
//     positional: { name: 'block', choices: ['a', 'b'] },    // optional
//   });
// Every value is a string, a flag is true or false. An unknown option, a missing
// value or a wrong positional ends the script with exit code 2 before anything
// runs.

export class OptionError extends Error {}

/** Parses the arguments. Throws OptionError when they do not fit the declaration. */
export function parseOptions(argv, declaration) {
  const declared = declaration.options ?? {};
  const values = {};
  for (const [name, spec] of Object.entries(declared)) values[name] = spec.value === undefined ? false : (spec.default ?? null);
  const positionals = [];
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const name = arg.slice(2);
    const spec = declared[name];
    if (spec === undefined) {
      throw new OptionError(`unknown option ${arg}; the options are ${Object.keys(declared).map((known) => `--${known}`).join(', ') || 'none'}`);
    }
    if (spec.value === undefined) {
      values[name] = true;
      continue;
    }
    const value = argv[at + 1];
    if (value === undefined || value.startsWith('--')) throw new OptionError(`option ${arg} needs a value: ${spec.value}`);
    values[name] = value;
    at += 1;
  }
  const positional = declaration.positional;
  if (positional === undefined) {
    if (positionals.length > 0) throw new OptionError(`unexpected argument "${positionals[0]}"`);
  } else {
    if (positionals.length !== 1) throw new OptionError(`one ${positional.name} is needed: ${positional.choices.join(', ')}`);
    if (!positional.choices.includes(positionals[0])) {
      throw new OptionError(`unknown ${positional.name} "${positionals[0]}"; it is one of ${positional.choices.join(', ')}`);
    }
    values[positional.name] = positionals[0];
  }
  for (const [name, spec] of Object.entries(declared)) {
    if (spec.required === true && values[name] === null) throw new OptionError(`option --${name} is required`);
  }
  return values;
}

/** The first lines of a run: what it runs with, and its own time limit. */
export function describeRun(declaration, values) {
  const shown = Object.entries(values)
    .map(([name, value]) => `${name}=${value === null ? '(none)' : String(value)}`)
    .join(' ');
  // The limit is a number, or a function of the values when an option sets it.
  const limit = typeof declaration.limitMinutes === 'function' ? declaration.limitMinutes(values) : declaration.limitMinutes;
  return [`${declaration.script}: ${shown || 'no options'}`, `time limit: ${limit} minutes, held by the script`];
}

/**
 * Parses, prints the first lines, and returns the values. On a wrong option it
 * prints why and exits with code 2.
 */
export function readOptions(argv, declaration, { log = console.log, exit = process.exit } = {}) {
  let values;
  try {
    values = parseOptions(argv, declaration);
  } catch (error) {
    if (!(error instanceof OptionError)) throw error;
    log(`${declaration.script}: ${error.message}`);
    for (const [name, spec] of Object.entries(declaration.options ?? {})) {
      log(`  --${name}${spec.value === undefined ? '' : ` ${spec.value}`}  ${spec.help ?? ''}${spec.default === undefined ? '' : ` (default ${spec.default})`}`);
    }
    exit(2);
    return null;
  }
  for (const line of describeRun(declaration, values)) log(line);
  return values;
}

/**
 * Holds a Node run to its time limit: at the limit `onLimit` is called (to
 * write what there is) and the process exits with code 3. Returns a function
 * that calls the limit off, for a run that finished.
 */
export function holdToLimit(limitMinutes, onLimit, { exit = process.exit, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const timer = setTimer(() => {
    try {
      onLimit();
    } finally {
      exit(3);
    }
  }, limitMinutes * 60_000);
  if (typeof timer?.unref === 'function') timer.unref();
  return () => clearTimer(timer);
}
