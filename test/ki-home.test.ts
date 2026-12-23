// KI_HOME is read when a call needs the store, not when the service is made, so a bad value fails only that call.
// A program can make its service at start and still start when KI_HOME is wrong.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { strayHomeEntries, tempDir } from './helpers.js';
import { KiError, KiHomeError, KiService, copyItemsFromRoots, resolveKiHome } from '../src/index.js';

/** Runs `body` with KI_HOME set to `value`, and clears it again after. */
async function withKiHome(value: string, body: () => Promise<void> | void): Promise<void> {
  process.env.KI_HOME = value;
  try {
    await body();
  } finally {
    delete process.env.KI_HOME;
  }
}

describe('KI_HOME is read on use', () => {
  it('a bad KI_HOME does not stop making the service: each call fails, and works once KI_HOME is fixed', async () => {
    let service: KiService | undefined;
    await withKiHome('relative/store', async () => {
      service = new KiService();
      await assert.rejects(service.listKnowledgeItems(), /KI_HOME must be an absolute path/);
      await assert.rejects(service.readKnowledgeItem('x'), /KI_HOME must be an absolute path/);
    });
    const good = tempDir('env-store');
    await withKiHome(good, async () => {
      assert.equal(service?.home, good);
      await service?.upsertKnowledgeItem({ slug: 'fixed', summary: 's', artifacts: [] });
      assert.deepEqual((await service?.listKnowledgeItems())?.map((i) => i.slug), ['fixed']);
    });
  });

  it('a bad KI_HOME is a KiHomeError, a kind of KiError; a bad folder given in code is not', async () => {
    const isKiHomeError = (error: unknown): boolean => error instanceof KiHomeError && error instanceof KiError && error.name === 'KiHomeError';
    assert.throws(() => resolveKiHome({ KI_HOME: 'relative/store' }), isKiHomeError);
    await withKiHome('relative/store', async () => {
      const service = new KiService();
      assert.throws(() => service.home, isKiHomeError);
      const calls: Array<() => Promise<unknown>> = [
        () => service.listKnowledgeItemsReport(),
        () => service.readKnowledgeItem('x'),
        () => service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] }),
        () => service.setApproval('x', 'draft'),
        () => service.validateKnowledgeItem('x'),
        () => service.validateAll(),
        () => copyItemsFromRoots({ roots: [] }),
      ];
      for (const call of calls) await assert.rejects(call(), isKiHomeError);
    });
    assert.throws(
      () => new KiService({ home: 'relative/store' }),
      (error: unknown) => error instanceof KiError && !(error instanceof KiHomeError)
    );
  });

  it('an empty KI_HOME means the default store, as an unset one does', () => {
    assert.equal(resolveKiHome({ KI_HOME: '' }), resolveKiHome({}));
  });

  it('touched nothing in the home folder but the temp folders of these tests', () => {
    assert.deepEqual(strayHomeEntries(), []);
  });
});
