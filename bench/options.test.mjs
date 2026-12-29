import { describe, expect, it } from 'vitest';
import { OptionError, describeRun, holdToLimit, parseOptions, readOptions } from './options.mjs';

const declaration = {
  script: 'node run.mjs',
  limitMinutes: 10,
  options: {
    until: { value: 'SECONDS', default: '600', help: 'simulated seconds' },
    name: { value: 'NAME' },
    shots: { help: 'take the screenshots' },
  },
};

describe('the options of a script', () => {
  it('gives every option its value or its default, and a flag true or false', () => {
    expect(parseOptions([], declaration)).toEqual({ until: '600', name: null, shots: false });
    expect(parseOptions(['--until', '5', '--shots', '--name', 'a'], declaration)).toEqual({ until: '5', name: 'a', shots: true });
  });

  it('refuses an option it does not know', () => {
    expect(() => parseOptions(['--untill', '5'], declaration)).toThrow(OptionError);
    expect(() => parseOptions(['--untill', '5'], declaration)).toThrow(/unknown option --untill/);
  });

  it('refuses several options handed over as one argument, which a shell that does not split a variable does', () => {
    expect(() => parseOptions(['--until 5 --name a'], declaration)).toThrow(/unknown option/);
  });

  it('refuses an option without its value, and an argument nobody asked for', () => {
    expect(() => parseOptions(['--until'], declaration)).toThrow(/needs a value/);
    expect(() => parseOptions(['--until', '--shots'], declaration)).toThrow(/needs a value/);
    expect(() => parseOptions(['stray'], declaration)).toThrow(/unexpected argument/);
  });

  it('takes one positional argument from a fixed list, when the script declares one', () => {
    const blocks = { ...declaration, positional: { name: 'block', choices: ['one', 'two'] } };
    expect(parseOptions(['two', '--shots'], blocks)).toEqual({ until: '600', name: null, shots: true, block: 'two' });
    expect(() => parseOptions([], blocks)).toThrow(/one block is needed/);
    expect(() => parseOptions(['three'], blocks)).toThrow(/unknown block/);
  });

  it('refuses a run without a required option', () => {
    const needsName = { ...declaration, options: { ...declaration.options, name: { value: 'NAME', required: true } } };
    expect(() => parseOptions([], needsName)).toThrow(/--name is required/);
  });

  it('says what it runs with and its time limit, as its first lines', () => {
    const lines = [];
    const values = readOptions(['--until', '5'], declaration, { log: (line) => lines.push(line), exit: () => {} });
    expect(values).toEqual({ until: '5', name: null, shots: false });
    expect(lines).toEqual(describeRun(declaration, values));
    expect(lines[0]).toBe('node run.mjs: until=5 name=(none) shots=false');
    expect(lines[1]).toBe('time limit: 10 minutes, held by the script');
  });

  it('takes its limit from an option when the script says so', () => {
    const byOption = { ...declaration, limitMinutes: (values) => Number(values.until) / 60 };
    expect(describeRun(byOption, { until: '120' })[1]).toBe('time limit: 2 minutes, held by the script');
  });

  it('exits with code 2 on a wrong option, before anything runs', () => {
    const lines = [];
    let code = null;
    const values = readOptions(['--nope'], declaration, { log: (line) => lines.push(line), exit: (value) => (code = value) });
    expect(values).toBeNull();
    expect(code).toBe(2);
    expect(lines[0]).toMatch(/unknown option --nope/);
  });
});

describe('the time limit of a Node run', () => {
  it('writes what there is and exits with code 3 at the limit', () => {
    const events = [];
    let fire = null;
    holdToLimit(2, () => events.push('written'), { exit: (code) => events.push(`exit ${code}`), setTimer: (fn, ms) => ((fire = fn), events.push(`timer ${ms}`), {}), clearTimer: () => {} });
    expect(events).toEqual(['timer 120000']);
    fire();
    expect(events).toEqual(['timer 120000', 'written', 'exit 3']);
  });

  it('exits even when writing fails, and can be called off', () => {
    const events = [];
    let fire = null;
    const off = holdToLimit(1, () => { throw new Error('disk'); }, { exit: (code) => events.push(`exit ${code}`), setTimer: (fn) => ((fire = fn), 'timer'), clearTimer: (timer) => events.push(`cleared ${timer}`) });
    expect(() => fire()).toThrow(/disk/);
    expect(events).toEqual(['exit 3']);
    off();
    expect(events).toEqual(['exit 3', 'cleared timer']);
  });
});
