import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { describeAttempt, describeTest, recordFileName } from '../src/attempt.ts';

const root = path.resolve('/repo/apps/shop');

/** The TestInfo fields niddy reads, for a test in tests/cart.spec.ts. */
function info(overrides: Record<string, unknown> = {}) {
  return {
    testId: 'a1b2c3d4e5f6a7b8c9d0-e1f2a3b4c5d6e7f8a9b0',
    file: path.join(root, 'tests', 'cart.spec.ts'),
    title: 'adds a reel',
    titlePath: ['tests/cart.spec.ts', 'cart', 'adds a reel'],
    tags: ['@smoke', '@cart'],
    project: { name: 'chromium' },
    retry: 0,
    repeatEachIndex: 0,
    status: 'passed',
    duration: 1234,
    workerIndex: 3,
    parallelIndex: 1,
    config: { shard: null },
    ...overrides,
  } as unknown as Parameters<typeof describeAttempt>[0];
}

describe('describeTest', () => {
  test('keeps the test ID, a repo-relative file, the title path without the file, and the tags', () => {
    assert.deepEqual(describeTest(info(), root), {
      id: 'a1b2c3d4e5f6a7b8c9d0-e1f2a3b4c5d6e7f8a9b0',
      file: 'tests/cart.spec.ts',
      title: 'adds a reel',
      titlePath: ['cart', 'adds a reel'],
      project: 'chromium',
      tags: ['@cart', '@smoke'],
    });
  });
});

describe('describeAttempt', () => {
  test('records retry, status, duration, worker, slot and the earlier tests in the worker', () => {
    const attempt = describeAttempt(info({ retry: 1, status: 'failed', workerIndex: 4 }), ['t-1', 't-2'], 1_700_000_000_000);
    assert.deepEqual(attempt, {
      retry: 1,
      repeatEachIndex: 0,
      status: 'failed',
      durationMs: 1234,
      startedAt: 1_700_000_000_000,
      worker: 4,
      parallelIndex: 1,
      shard: null,
      earlierTestsInWorker: ['t-1', 't-2'],
    });
  });

  test("takes the shard from Playwright's config, counting from 1 as --shard does", () => {
    const attempt = describeAttempt(info({ config: { shard: { current: 2, total: 3 } } }), [], 0);
    assert.deepEqual(attempt.shard, { index: 2, total: 3 });
  });

  test('copies the earlier-tests list, so later tests in the worker cannot change a written attempt', () => {
    const history = ['t-1'];
    const attempt = describeAttempt(info(), history, 0);
    history.push('t-2');
    assert.deepEqual(attempt.earlierTestsInWorker, ['t-1']);
  });
});

describe('recordFileName', () => {
  const name = (overrides: Record<string, unknown> = {}) => {
    const i = info(overrides);
    return recordFileName(describeTest(i, root), describeAttempt(i, [], 0));
  };

  test('is readable and ends with the test ID and retry number', () => {
    assert.equal(name(), 'tests-cart-spec-ts-chromium-cart-adds-a-reel-a1b2c3d4e5f6a7b8c9d0-e1f2a3b4c5d6e7f8a9b0-r0.json');
  });

  test('differs for each retry, repeat and project, so no attempt overwrites another', () => {
    const names = [
      name(),
      name({ retry: 1 }),
      name({ retry: 2 }),
      name({ repeatEachIndex: 1 }),
      name({ testId: 'ffff-0000', project: { name: 'firefox' } }),
    ];
    assert.equal(new Set(names).size, names.length);
  });

  test('tells apart tests whose titles read the same once simplified', () => {
    const a = name({ testId: 'id-a', title: 'a/b', titlePath: ['tests/cart.spec.ts', 'a/b'] });
    const b = name({ testId: 'id-b', title: 'a b', titlePath: ['tests/cart.spec.ts', 'a b'] });
    assert.notEqual(a, b);
  });

  test('keeps long titles to a safe length', () => {
    const long = 'x'.repeat(500);
    assert.ok(name({ title: long, titlePath: ['tests/cart.spec.ts', long] }).length < 200);
  });
});
