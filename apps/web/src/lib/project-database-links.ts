import type { DatabaseInstance, ServerNode } from "@prisma/client";
import { attachContainerToNetworkOnNode } from "@/lib/agent-client";
import { decryptSecret } from "@/lib/crypto";

type DeploymentDatabase = Pick<
  DatabaseInstance,
  "id" | "name" | "nodeId" | "containerId" | "dbUser" | "dbName" | "encryptedPassword"
>;

export async function attachProjectDatabaseLinks({
  node,
  projectId,
  databaseLinks,
  envVars,
}: {
  node: ServerNode;
  projectId: string;
  databaseLinks: Array<{ envKey: string; database: DeploymentDatabase }>;
  envVars: Record<string, string>;
}): Promise<string> {
  const networkName = `olivia-net-${projectId}`;

  for (const link of databaseLinks) {
    const database = link.database;
    if (database.nodeId !== node.id) {
      throw new Error(`Database "${database.name}" is on a different node than this project`);
    }
    if (!database.containerId) {
      throw new Error(`Database "${database.name}" does not have a running container`);
    }

    await attachContainerToNetworkOnNode(node, {
      networkName,
      containerId: database.containerId,
    });

    const dbPassword = decryptSecret(database.encryptedPassword);
    const dbHost = `olivia-db-${database.id}`;
    envVars[link.envKey] = `postgresql://${database.dbUser}:${encodeURIComponent(
      dbPassword,
    )}@${dbHost}:5432/${database.dbName}`;
  }

  return networkName;
}
