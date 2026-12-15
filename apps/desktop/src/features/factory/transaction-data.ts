import type { WorkOrderNote } from "./factory-model";

export const scopes = {
  personal: "仅自己",
  members: "指定成员",
  organization: "组织全员",
};
export type Scope = keyof typeof scopes;
export type Person = { id: string; name: string };
export type TransactionLink = {
  id: string;
  name: string;
  scope?: Scope;
  version?: number;
  owner?: Person;
  members?: Person[];
};
export type Transaction = TransactionLink & {
  description: string;
  status: "active" | "completed";
  createdAt: string;
  updatedAt: string;
  creator?: Person;
  canManage?: boolean;
};
export type TransactionDirectory = { path: string; purpose: string };
export type TransactionTask = {
  id: string;
  goal: string;
  state: string;
  executionMode?: string;
  createdAt: string;
  mine?: boolean;
  requester?: Person;
};
export type Memory = {
  notes?: WorkOrderNote[];
  transactionStatus: Transaction["status"];
  id: string;
  kind: string;
  summary: string;
  taskId: string | null;
  createdAt: string;
  results: { path: string; title: string; artifactId?: string }[];
  actor?: Person;
  revokedAt?: string | null;
  replacesId?: string | null;
};
export type Detail = Transaction & {
  archivePending?: number;
  nextTasks?: string | null;
  nextMemory?: string | null;
  directories: TransactionDirectory[];
  tasks: TransactionTask[];
  memory: Memory[];
  decisions?: Memory[];
};

export function audience(tx: TransactionLink) {
  if (tx.scope !== "members" || !tx.members)
    return scopes[tx.scope ?? "personal"];
  const names = [tx.owner, ...tx.members]
    .filter(Boolean)
    .map((person) => person?.name);
  return "指定成员 · " + names.join("、");
}

export function versionOf(tx: TransactionLink) {
  return tx.version === undefined ? {} : { version: tx.version };
}
