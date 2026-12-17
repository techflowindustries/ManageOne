import { requireMembership } from "@/lib/auth/session";
import { getShellData, shellUser } from "@/lib/shell-data";
import { db } from "@/lib/db";
import { AppShell } from "@/components/app-shell";
import { logoutAction } from "./actions";

export const metadata = {
  robots: { index: false, follow: false },
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireMembership();
  const [data, unit] = await Promise.all([
    getShellData(session.membership, session.user.id),
    session.membership.unitId
      ? db.unit.findFirst({
          where: { id: session.membership.unitId, companyId: session.membership.companyId },
          select: { name: true },
        })
      : Promise.resolve(null),
  ]);

  return (
    <AppShell
      user={shellUser(session)}
      company={{
        id: session.membership.company.id,
        name: session.membership.company.name,
        businessType: session.membership.company.businessType,
        brandColor: session.membership.company.settings?.brandColor ?? null,
        unitName: unit?.name ?? null,
      }}
      subscription={data.subscription}
      allowedModules={data.allowedModules}
      badges={data.badges}
      unreadNotifications={data.unreadNotifications}
      logoutAction={logoutAction}
      currentPath="/painel"
    >
      {children}
    </AppShell>
  );
}
