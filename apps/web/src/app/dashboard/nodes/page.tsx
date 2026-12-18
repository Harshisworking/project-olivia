import { redirect } from "next/navigation";
import { Suspense } from "react";
import { auth } from "@/auth";
import NodesDashboardClient from "./nodes-dashboard-client";

async function AuthenticatedNodesPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  return <NodesDashboardClient isAdmin={session.user.role === "ADMIN"} />;
}

export default function NodesPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-64 flex items-center justify-center text-sm text-zinc-400">
          Loading server nodes...
        </div>
      }
    >
      <AuthenticatedNodesPage />
    </Suspense>
  );
}
