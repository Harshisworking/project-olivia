import { Suspense } from "react";
import WorkspaceDetailClient from "@/components/workspaces/WorkspaceDetailClient";

async function WorkspaceDetailLoader({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <WorkspaceDetailClient workspaceId={id} />;
}

export default function WorkspaceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-sm text-zinc-400">Loading workspace...</div>
      }
    >
      <WorkspaceDetailLoader params={params} />
    </Suspense>
  );
}
