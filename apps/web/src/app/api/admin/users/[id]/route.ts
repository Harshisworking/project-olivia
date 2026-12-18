import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

const updateUserSchema = z
  .object({
    isApproved: z.boolean().optional(),
    role: z.enum(["ADMIN", "USER"]).optional(),
  })
  .refine((value) => value.isApproved !== undefined || value.role !== undefined, {
    message: "At least one user field must be provided",
  });

const userSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  isApproved: true,
  expiresAt: true,
  createdAt: true,
} as const;

export async function PATCH(request: Request, { params }: RouteContext): Promise<Response> {
  const { session, error } = await requireSession({ requireAdmin: true });
  if (error) return error;

  const { id } = await params;
  const parsed = updateUserSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid user update", details: parsed.error.issues },
      { status: 400 },
    );
  }

  if (
    id === session.user.id &&
    (parsed.data.role === "USER" || parsed.data.isApproved === false)
  ) {
    return Response.json({ error: "You cannot demote or suspend your own account" }, { status: 400 });
  }

  try {
    const user = await db.user.update({
      where: { id },
      data: parsed.data,
      select: userSelect,
    });
    return Response.json(user);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      return Response.json({ error: "User not found" }, { status: 404 });
    }
    throw error;
  }
}

export async function DELETE(_request: Request, { params }: RouteContext): Promise<Response> {
  const { session, error } = await requireSession({ requireAdmin: true });
  if (error) return error;

  const { id } = await params;
  if (id === session.user.id) {
    return Response.json({ error: "You cannot delete your own account" }, { status: 400 });
  }

  try {
    await db.user.delete({ where: { id } });
    return Response.json({ deleted: true });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      return Response.json({ error: "User not found" }, { status: 404 });
    }
    throw error;
  }
}
