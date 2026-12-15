import type { Metadata } from "next";
import { UserCog, Users } from "lucide-react";
import { requireManager } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { formatDate } from "@/lib/format";
import { moduleLabel, roleLabel } from "@/lib/labels";
import { MemberCreateForm } from "./member-create-form";
import { MemberEditor } from "./member-editor";
import type { Membership } from "@prisma/client";

export const metadata: Metadata = { title: "Equipe" };

type MembershipWithUser = Membership & { user: { id: string; name: string; email: string; status: string } };

export default async function TeamPage() {
  const session = await requireManager();
  const companyId = session.membership.companyId;
  const actorIsOwner = session.membership.role === "PROPRIETARIO";

  const memberships = (await db.membership.findMany({
    where: { companyId },
    include: { user: { select: { id: true, name: true, email: true, status: true } } },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    take: 500,
  })) as MembershipWithUser[];

  const activeCount = memberships.filter((member) => member.active).length;
  const adminCount = memberships.filter((member) => member.role === "ADMINISTRADOR").length;
  const employeeCount = memberships.filter((member) => member.role === "FUNCIONARIO").length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Equipe"
        description="Acessos da empresa. Somente proprietário e administradores gerenciam esta área."
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Pessoas" value={String(memberships.length)} hint={`${activeCount} com acesso ativo`} />
        <StatTile label="Administradores" value={String(adminCount)} tone="brand" />
        <StatTile label="Funcionários" value={String(employeeCount)} />
        <StatTile label="Proprietário" value={String(memberships.filter((member) => member.role === "PROPRIETARIO").length)} hint="acesso total" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.05fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users size={15} className="text-muted" aria-hidden /> Pessoas com acesso
            </CardTitle>
          </CardHeader>
          <CardBody className="space-y-2.5">
            {memberships.map((member) => {
              const isSelf = member.userId === session.user.id;
              const isOwner = member.role === "PROPRIETARIO";
              const editable = !isOwner && !isSelf && (actorIsOwner || member.role !== "ADMINISTRADOR");
              return (
                <details key={member.id} className="group rounded-lg border border-line">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2.5 marker:content-none">
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-ink">
                        {member.user.name}
                        {isSelf ? <span className="ml-1.5 text-[10.5px] font-normal text-muted">(você)</span> : null}
                      </p>
                      <p className="truncate text-[11px] text-muted">{member.user.email}</p>
                    </div>
                    <span className="ml-auto flex flex-wrap items-center gap-1.5">
                      <Badge tone={isOwner ? "navy" : member.role === "ADMINISTRADOR" ? "brand" : "neutral"}>
                        {roleLabel[member.role]}
                      </Badge>
                      <Badge tone={member.active ? "success" : "danger"}>{member.active ? "Ativo" : "Inativo"}</Badge>
                    </span>
                  </summary>
                  <div className="border-t border-line px-3 py-3">
                    {editable ? (
                      <MemberEditor
                        member={{
                          membershipId: member.id,
                          name: member.user.name,
                          role: member.role,
                          jobTitle: member.jobTitle ?? "",
                          moduleAccess: member.moduleAccess,
                          active: member.active,
                        }}
                        canManageAdmins={actorIsOwner}
                      />
                    ) : (
                      <div className="space-y-1.5 text-[12px] text-muted">
                        <p>
                          Perfil: <span className="font-medium text-ink">{roleLabel[member.role]}</span>
                          {member.jobTitle ? ` · ${member.jobTitle}` : ""}
                        </p>
                        <p>Desde {formatDate(member.createdAt)}.</p>
                        {isOwner ? <p>O proprietário tem acesso total e não pode ser alterado por aqui.</p> : null}
                        {isSelf ? <p>Você não pode alterar o próprio perfil nem desativar o próprio acesso.</p> : null}
                        {!isOwner && !isSelf && !actorIsOwner ? (
                          <p>Somente o proprietário gerencia o acesso de administradores.</p>
                        ) : null}
                        {member.role === "FUNCIONARIO" && member.moduleAccess.length > 0 ? (
                          <p className="flex flex-wrap gap-1">
                            {member.moduleAccess.map((key) => (
                              <Badge key={key} tone="neutral">
                                {moduleLabel[key]}
                              </Badge>
                            ))}
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>
                </details>
              );
            })}
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserCog size={15} className="text-muted" aria-hidden /> Adicionar pessoa
            </CardTitle>
          </CardHeader>
          <CardBody>
            <MemberCreateForm canCreateAdmin={actorIsOwner} />
          </CardBody>
        </Card>
      </div>

      <p className="text-[11.5px] text-muted">
        O acesso é criado diretamente, sem convite por e-mail: compartilhe a senha inicial com a pessoa por um canal seguro.
        Somente o proprietário cria ou altera administradores; administradores gerenciam apenas funcionários. Ninguém altera o
        próprio acesso por esta tela.
      </p>
    </div>
  );
}
