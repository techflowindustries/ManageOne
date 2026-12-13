import "server-only";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { SESSION_COOKIE, SESSION_TTL_DAYS } from "@/lib/config";
import { generateToken, hashToken } from "@/lib/auth/tokens";

const DAY = 86_400_000;

export async function createSession({
  userId,
  activeCompanyId,
  ip,
  userAgent,
}: {
  userId: string;
  activeCompanyId?: string | null;
  ip?: string;
  userAgent?: string;
}): Promise<void> {
  const token = generateToken(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * DAY);

  await db.session.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      activeCompanyId: activeCompanyId ?? null,
      expiresAt,
      ip: ip?.slice(0, 100),
      userAgent: userAgent?.slice(0, 300),
    },
  });

  // Limpeza de sessões expiradas do mesmo usuário.
  await db.session
    .deleteMany({ where: { userId, expiresAt: { lt: new Date() } } })
    .catch(() => undefined);

  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await db.session.deleteMany({ where: { tokenHash: hashToken(token) } }).catch(() => undefined);
  }
  store.delete(SESSION_COOKIE);
}

export async function rotateSessionCompany(sessionId: string, companyId: string): Promise<void> {
  await db.session.update({ where: { id: sessionId }, data: { activeCompanyId: companyId } });
}

export async function destroyAllUserSessions(userId: string, exceptSessionId?: string): Promise<void> {
  await db.session.deleteMany({
    where: { userId, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
  });
}
