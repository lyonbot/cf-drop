import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

describe('Phase 4: Yjs Collaboration & Compaction', () => {
  it('converges concurrent edits and preserves full state across Y.mergeUpdates compaction', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const updates: Uint8Array[] = [];

    docA.on('update', (u: Uint8Array) => updates.push(u));
    docB.on('update', (u: Uint8Array) => updates.push(u));

    docA.getText('content').insert(0, '# Title\n');
    docB.getText('content').insert(0, 'Body line');

    // Sync A <-> B
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB));

    expect(docA.getText('content').toString()).toBe(docB.getText('content').toString());

    // Compact all updates into single snapshot and restore into fresh Y.Doc
    const compacted = Y.mergeUpdates(updates);
    const restored = new Y.Doc();
    Y.applyUpdate(restored, compacted);

    expect(restored.getText('content').toString()).toBe(docA.getText('content').toString());
    expect(restored.getText('content').toString()).toContain('# Title');
    expect(restored.getText('content').toString()).toContain('Body line');
  });
});
