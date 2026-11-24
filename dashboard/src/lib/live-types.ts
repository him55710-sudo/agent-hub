import type { ActiveRole } from "./operating-guide";

export type LiveMessage = {
  id: string;
  at: string;
  from: ActiveRole | "오너" | "System";
  to: string;
  body: string;
  kind: "message" | "answer" | "activity";
  state?: "queued" | "delivered" | "failed";
  itemId?: string;
  turnId?: string;
  streaming?: boolean;
  deliveredTo?: string[];
  dispatchingTo?: string[];
  rootId?: string;
};
export type LiveSession = {
  role: ActiveRole;
  threadId?: string;
  turnId?: string;
  status: "idle" | "working" | "waiting" | "offline";
  detail?: string;
  currentRequest?: string;
  bridgeVersion?: number;
  previousThreadIds?: string[];
};
export type LiveApproval = {
  id: string;
  roomId: string;
  role: ActiveRole;
  method: string;
  body: string;
};
export type LiveRoom = {
  id: string;
  title: string;
  workspace: string;
  createdAt: string;
  paused: boolean;
  sessions: LiveSession[];
  messages: LiveMessage[];
  notion?: { state: "pending" | "synced" | "error"; detail: string; lastMessageId?: string; pageId?: string };
};
export type LiveSnapshot = {
  rooms: LiveRoom[];
  approvals: LiveApproval[];
  connection: { ready: boolean; detail: string; retryAt?: number };
};
