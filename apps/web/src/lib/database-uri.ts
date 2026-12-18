import type { DatabaseEngine } from "@olivia/shared";

export interface FormattedDatabaseInstance {
  id: string;
  name: string;
  engine: DatabaseEngine;
  status: string;
  host: string;
  port: number;
  dbName: string;
  dbUser: string;
  password: string | null;
  connectionUri: string;
  containerId: string | null;
  volumeName: string;
  nodeId: string;
  nodeName: string;
  createdAt: string;
  updatedAt: string;
}

export function formatDatabaseInstance(params: {
  db: {
    id: string;
    name: string;
    engine: DatabaseEngine;
    status: string;
    dbName: string;
    dbUser: string;
    hostPort: number;
    containerId: string | null;
    volumeName: string;
    nodeId: string;
    createdAt: Date;
    updatedAt: Date;
  };
  node: {
    name: string;
    tailscaleIp: string;
  };
  plainPassword?: string;
  reveal?: boolean;
}): FormattedDatabaseInstance {
  const { db, node, plainPassword, reveal = false } = params;
  const host = node.tailscaleIp;
  const displayPassword =
    reveal && plainPassword ? plainPassword : "********";

  const connectionUri =
    db.engine === "POSTGRES"
      ? `postgresql://${db.dbUser}:${displayPassword}@${host}:${db.hostPort}/${db.dbName}`
      : `mongodb://${db.dbUser}:${displayPassword}@${host}:${db.hostPort}/${db.dbName}?authSource=admin`;

  return {
    id: db.id,
    name: db.name,
    engine: db.engine,
    status: db.status,
    host,
    port: db.hostPort,
    dbName: db.dbName,
    dbUser: db.dbUser,
    password: reveal && plainPassword ? plainPassword : null,
    connectionUri,
    containerId: db.containerId,
    volumeName: db.volumeName,
    nodeId: db.nodeId,
    nodeName: node.name,
    createdAt: db.createdAt.toISOString(),
    updatedAt: db.updatedAt.toISOString(),
  };
}