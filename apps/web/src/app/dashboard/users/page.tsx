import { UserRole } from "@prisma/client";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { auth } from "@/auth";
import UsersDashboardClient from "./users-dashboard-client";

async function AuthenticatedUsersPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  if (session.user.role !== UserRole.ADMIN) redirect("/dashboard");

  return <UsersDashboardClient currentUserId={session.user.id} />;
}

export default function UsersPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-64 flex items-center justify-center text-sm text-zinc-400">
          Loading users...
        </div>
      }
    >
      <AuthenticatedUsersPage />
    </Suspense>
  );
}
