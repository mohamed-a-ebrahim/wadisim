// The rule of D-058 and ADR-006 amendment 3: a wrong Node is refused, and a
// result file says what made it.

import { describe, expect, it } from 'vitest';
import { madeBy, majorOf, nodeProblem, pinnedNode } from './provenance.mjs';

describe('the pinned Node', () => {
  it('reads a major version with or without the v', () => {
    expect(majorOf('24.18.0')).toBe(24);
    expect(majorOf('v22.23.1\n')).toBe(22);
    expect(majorOf('24')).toBe(24);
    expect(Number.isNaN(majorOf('lts/iron'))).toBe(true);
    expect(Number.isNaN(majorOf(''))).toBe(true);
  });

  it('accepts any Node of the pinned major version', () => {
    expect(nodeProblem('24.18.0', '24.18.0')).toBeNull();
    expect(nodeProblem('24.18.0\n', 'v24.2.0')).toBeNull();
  });

  it('refuses another major version, and says both', () => {
    const problem = nodeProblem('22.23.1', '24.18.0');
    expect(problem).toContain('Node 24.18.0');
    expect(problem).toContain('pinned to Node 22');
    expect(nodeProblem('24.18.0', '22.23.1')).not.toBeNull();
    expect(nodeProblem('24.18.0', '240.0.0')).not.toBeNull();
  });

  it('refuses a pin or a Node it cannot read', () => {
    expect(nodeProblem('', '24.18.0')).toContain('.node-version');
    expect(nodeProblem('24.18.0', 'unknown')).toContain('running Node');
  });

  it('the Node that runs these tests is the pinned one', () => {
    expect(nodeProblem(pinnedNode(), process.versions.node)).toBeNull();
  });
});

describe('the record of a run', () => {
  it('says what made it', () => {
    const options = { until: '300' };
    const record = madeBy(options, { browser: 'Chrome/1.2.3' });
    expect(record.node).toBe(process.versions.node);
    expect(record.nodePath).toBe(process.execPath);
    expect(record.platform).toMatch(/^\w+ \w+$/);
    expect(record.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(typeof record.treeClean).toBe('boolean');
    expect(record.changed.length).toBeLessThanOrEqual(20);
    expect(record.browser).toBe('Chrome/1.2.3');
    expect(record.options).toBe(options);
  });
});
