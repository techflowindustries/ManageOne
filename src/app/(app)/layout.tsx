import { requireMembership } from "@/lib/auth/session";
import { getShellData, shellUser } from "@/lib/shell-data";
import { AppShell } from "@/components/app-shell";
import { logoutAction } from "./actions";

export const metadata = {
  robots: { index: false, follow: false },
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireMembership();
  const data = await getShellData(session.membership, session.user.id);

  return (
    <AppShell
      user={shellUser(session)}
      company={{
        id: session.membership.company.id,
        name: session.membership.company.name,
        businessType: session.membership.company.businessType,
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
