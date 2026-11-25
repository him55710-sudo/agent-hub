import type { LiveMessage, LiveRoom, LiveSnapshot } from "./live-types";

type RoomMeta = Omit<LiveRoom, "messages">;
export type LivePatch = {
  connection?: LiveSnapshot["connection"];
  approvals?: LiveSnapshot["approvals"];
  removedRooms?: string[];
  rooms: { id: string; meta?: RoomMeta; messages: LiveMessage[]; removed?: string[] }[];
};

// Each browser receives full history once. Subsequent events carry only changed entries.
export function livePatchPublisher() {
  const metadata = new Map<string, string>();
  const messages = new Map<string, Map<string, string>>();
  let connection = "", approvals = "";
  return (state: LiveSnapshot): LivePatch | undefined => {
    const patch: LivePatch = { rooms: [] };
    const nextConnection = JSON.stringify(state.connection), nextApprovals = JSON.stringify(state.approvals);
    if (connection !== nextConnection) { patch.connection = state.connection; connection = nextConnection; }
    if (approvals !== nextApprovals) { patch.approvals = state.approvals; approvals = nextApprovals; }
    for (const room of state.rooms) {
      const { messages: entries, ...meta } = room;
      const encoded = JSON.stringify(meta);
      const changedMeta = metadata.get(room.id) !== encoded;
      metadata.set(room.id, encoded);
      const known = messages.get(room.id) ?? new Map<string, string>();
      const updated = entries.filter(entry => {
        const encodedEntry = JSON.stringify(entry);
        if (known.get(entry.id) === encodedEntry) return false;
        known.set(entry.id, encodedEntry);
        return true;
      });
      const ids = new Set(entries.map(m => m.id));
      const removed = [...known.keys()].filter(id => !ids.has(id));
      for (const id of removed) known.delete(id);
      messages.set(room.id, known);
      if (changedMeta || updated.length || removed.length) patch.rooms.push({
        id: room.id, ...(changedMeta ? { meta } : {}), messages: updated,
        ...(removed.length ? { removed } : {}),
      });
    }
    const roomIds = new Set(state.rooms.map(r => r.id));
    const removedRooms = [...metadata.keys()].filter(id => !roomIds.has(id));
    for (const id of removedRooms) { metadata.delete(id); messages.delete(id); }
    if (removedRooms.length) patch.removedRooms = removedRooms;
    return patch.rooms.length || removedRooms.length || patch.connection || patch.approvals ? patch : undefined;
  };
}

export function applyLivePatch(state: LiveSnapshot, patch: LivePatch): LiveSnapshot {
  const changes = new Map(patch.rooms.map(r => [r.id, r]));
  const rooms = state.rooms.filter(r => !patch.removedRooms?.includes(r.id)).map(room => {
    const change = changes.get(room.id);
    if (!change) return room;
    changes.delete(room.id);
    const updated = new Map(change.messages.map(m => [m.id, m]));
    const entries = room.messages.filter(m => !change.removed?.includes(m.id)).map(m => {
      const value = updated.get(m.id);
      updated.delete(m.id);
      return value ?? m;
    });
    return { ...(change.meta ?? room), messages: [...entries, ...updated.values()] };
  });
  for (const change of changes.values()) {
    if (change.meta) rooms.push({ ...change.meta, messages: change.messages });
  }
  return { rooms, connection: patch.connection ?? state.connection, approvals: patch.approvals ?? state.approvals };
}
