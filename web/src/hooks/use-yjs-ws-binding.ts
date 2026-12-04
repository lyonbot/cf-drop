import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { useEffect, type RefObject } from 'react';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import type * as Y from 'yjs';

/**
 * Speaks the LiveRoomDO control-channel Yjs protocol (frame type 0 = sync, 1 = awareness)
 * between the doc/awareness and the shared control WebSocket. Refs are read when the effect
 * runs, so callers must create the doc in an effect declared before this hook.
 */
export function useYjsWsBinding(opts: {
  ws: WebSocket | null;
  ydocRef: RefObject<Y.Doc | null>;
  awarenessRef: RefObject<awarenessProtocol.Awareness | null>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { ws, ydocRef, awarenessRef, onDirtyChange } = opts;

  useEffect(() => {
    const ydoc = ydocRef.current;
    const awareness = awarenessRef.current;
    if (!ws || !ydoc || !awareness) return;

    const sendBinary = (data: Uint8Array) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data.slice());
      }
    };

    const sendSyncStep1 = () => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeSyncStep1(encoder, ydoc);
      sendBinary(encoding.toUint8Array(encoder));
    };

    const onYDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote') return;
      onDirtyChange(true);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeUpdate(encoder, update);
      sendBinary(encoding.toUint8Array(encoder));
    };

    const onAwarenessUpdate = ({
      added,
      updated,
      removed,
    }: {
      added: number[];
      updated: number[];
      removed: number[];
    }) => {
      const changed = added.concat(updated).concat(removed);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changed)
      );
      sendBinary(encoding.toUint8Array(encoder));
    };

    const onWsMessage = async (event: MessageEvent) => {
      let bytes: Uint8Array | null = null;
      if (event.data instanceof ArrayBuffer) {
        bytes = new Uint8Array(event.data);
      } else if (event.data instanceof Blob) {
        bytes = new Uint8Array(await event.data.arrayBuffer());
      }
      if (!bytes || bytes.byteLength === 0) return;

      const decoder = decoding.createDecoder(bytes);
      const msgType = decoding.readVarUint(decoder);

      if (msgType === 0) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, 0);
        const syncType = syncProtocol.readSyncMessage(decoder, encoder, ydoc, 'remote');
        if (syncType === syncProtocol.messageYjsSyncStep2) {
          onDirtyChange(false);
        }
        if (encoding.length(encoder) > 1) {
          sendBinary(encoding.toUint8Array(encoder));
        }
      } else if (msgType === 1) {
        const update = decoding.readVarUint8Array(decoder);
        awarenessProtocol.applyAwarenessUpdate(awareness, update, 'remote');
      }
    };

    ydoc.on('update', onYDocUpdate);
    awareness.on('update', onAwarenessUpdate);
    ws.addEventListener('message', onWsMessage);
    ws.addEventListener('open', sendSyncStep1);

    if (ws.readyState === WebSocket.OPEN) {
      sendSyncStep1();
    }

    return () => {
      ydoc.off('update', onYDocUpdate);
      awareness.off('update', onAwarenessUpdate);
      ws.removeEventListener('message', onWsMessage);
      ws.removeEventListener('open', sendSyncStep1);
    };
  }, [ws, ydocRef, awarenessRef, onDirtyChange]);
}
