import test from 'node:test';
import assert from 'node:assert/strict';
import prisma from '../../../config/database.js';
import events from './matter-event.service.js';

test('event operations reject non-string matter IDs before a database lookup', async () => {
  for (const id of [null, {}, [], '', ' ']) {
    await assert.rejects(events.listEvents('lawyer', id as string, {}), /single matter ID/);
  }
});

test('deletion binds the event to the caller on both lookup and mutation', async t => {
  const scope = { id: 'event', matterId: 'matter', matter: { lawyerId: 'owner' } };
  const originalMatter = prisma.matter.findFirst;
  const originalFind = prisma.matterEvent.findFirst;
  const originalDelete = prisma.matterEvent.delete;
  t.after(() => {
    prisma.matter.findFirst = originalMatter;
    prisma.matterEvent.findFirst = originalFind;
    prisma.matterEvent.delete = originalDelete;
  });
  Object.assign(prisma.matter, { findFirst: async () => ({ id: 'matter' }) });
  const findFirst = async ({where}: {where: unknown}) => {
    assert.deepEqual(where, scope);
    return { id: 'event' };
  };
  const remove = t.mock.fn(async ({where}: {where: unknown}) => {
    assert.deepEqual(where, scope);
  });
  Object.assign(prisma.matterEvent, { findFirst, delete: remove });
  await events.deleteEvent('owner', 'matter', 'event');
  assert.equal(remove.mock.callCount(), 1);
});
