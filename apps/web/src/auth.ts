import crypto from "node:crypto";
import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import {
  getClientIp,
  getActiveDemoForIp,
  registerDemoForIp,
} from "@/lib/rate-limit";
import { reapExpiredDemos } from "./lib/demo-reaper";

const DEMO_TTL_MS = 45 * 60 * 1000; // 45-minute isolated demo session

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: UserRole;
      expiresAt: string | null;
    } & DefaultSession["user"];
  }

  interface User {
    role: UserRole;
    expiresAt: string | null;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60 },
  pages: {
    signIn: "/login",
  },
  providers: [
    Credentials({
      id: "credentials",
      name: "Email & Password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const email =
          typeof credentials?.email === "string"
            ? credentials.email.trim().toLowerCase()
            : "";
        const password =
          typeof credentials?.password === "string" ? credentials.password : "";

        if (!email || !password) return null;

        const user = await db.user.findUnique({ where: { email } });
        if (
          !user ||
          user.role === UserRole.DEMO ||
          !user.isApproved ||
          !user.passwordHash
        ) {
          return null;
        }

        const isValid = await bcrypt.compare(password, user.passwordHash);
        if (!isValid) return null;

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          expiresAt: null,
        };
      },
    }),
    Credentials({
      id: "demo",
      name: "Live Demo",
      credentials: {},
      async authorize(_credentials, request) {
        void reapExpiredDemos();

        const ip = getClientIp(request.headers);
        const existingEntry = getActiveDemoForIp(ip);
        // ... rest of your existing code
        if (existingEntry) {
          const existingUser = await db.user.findUnique({
            where: { id: existingEntry.userId },
          });

          if (
            existingUser &&
            existingUser.role === UserRole.DEMO &&
            existingUser.expiresAt &&
            existingUser.expiresAt.getTime() > Date.now()
          ) {
            return {
              id: existingUser.id,
              email: existingUser.email,
              name: existingUser.name,
              role: UserRole.DEMO,
              expiresAt: existingUser.expiresAt.toISOString(),
            };
          }
        }

        const slug = crypto.randomBytes(4).toString("hex");
        const expiresAt = new Date(Date.now() + DEMO_TTL_MS);

        const demoUser = await db.user.create({
          data: {
            email: `demo-${slug}@sandbox.olivia.dragoleo.site`,
            name: `Sandbox Visitor (${slug})`,
            role: UserRole.DEMO,
            isApproved: true,
            expiresAt,
          },
        });

        const registered = registerDemoForIp(ip, demoUser.id, DEMO_TTL_MS);
        if (!registered.allowed) {
          await db.user.delete({ where: { id: demoUser.id } }).catch(() => {});
          return null;
        }

        return {
          id: demoUser.id,
          email: demoUser.email,
          name: demoUser.name,
          role: UserRole.DEMO,
          expiresAt: expiresAt.toISOString(),
        };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.expiresAt = user.expiresAt;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as UserRole;
        session.user.expiresAt = (token.expiresAt as string | null) ?? null;
      }
      return session;
    },
  },
});