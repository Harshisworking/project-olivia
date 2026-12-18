import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";

const createUserSchema = z.object({
  email: z.string().trim().email().transform((email) => email.toLowerCase()),
  name: z.string().optional(),
  password: z.string().min(8),
  role: z.enum(["ADMIN", "USER"]),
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

export async function GET(): Promise<Response> {
  const { error } = await requireSession({ requireAdmin: true });
  if (error) return error;

  const users = await db.user.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      ...userSelect,
      _count: { select: { projects: true } },
    },
  });

  return Response.json(users);
}

export async function POST(request: Request): Promise<Response> {
  const { error } = await requireSession({ requireAdmin: true });
  if (error) return error;

  const parsed = createUserSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid user payload", details: parsed.error.issues },
      { status: 400 },
    );
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  try {
    const user = await db.user.create({
      data: {
        email: parsed.data.email,
        name: parsed.data.name,
        passwordHash,
        role: parsed.data.role,
        isApproved: true,
      },
      select: userSelect,
    });

    return Response.json(user, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return Response.json({ error: "A user with that email already exists" }, { status: 409 });
    }
    throw error;
  }
}
