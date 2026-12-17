import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, MapPin, Star, Users } from "lucide-react";
import { isManager, requireActiveSubscription } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { roleLabel } from "@/lib/labels";
import { AssignMemberUnitForm, CreateUnitForm, UnitRowActions } from "./unit-forms";

export const metadata: Metadata = { title: "Unidades" };

function locationLine(unit: {
  address: string | null;
  city: string | null;
  state: string | null;
}): string {
  const parts = [unit.address, [unit.city, unit.state].filter(Boolean).join("/")].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "Sem endereço informado";
}

export default async function UnitsPage() {
  const session = await requireActiveSubscription();
  const companyId = session.membership.companyId;
  const manager = isManager(session.membership.role);

  const [units, members] = await Promise.all([
    db.unit.findMany({
      where: { companyId },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        code: true,
        phone: true,
        address: true,
        city: true,
        state: true,
        active: true,
        isDefault: true,
        createdAt: true,
        _count: { select: { members: true } },
      },
    }),
    db.membership.findMany({
      where: { companyId },
      orderBy: [{ user: { name: "asc" } }],
      select: {
        id: true,
        role: true,
        jobTitle: true,
        unitId: true,
        user: { select: { name: true, email: true } },
      },
    }),
  ]);

  const unitOptions = units.map((unit) => ({
    id: unit.id,
    name: unit.name,
    code: unit.code,
    active: unit.active,
  }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Unidades"
        description="Filiais e unidades da empresa, unidade padrão e vínculo dos membros da equipe."
        actions={
          <Link
            href="/configuracoes"
            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-brand-strong hover:underline"
          >
            <ArrowLeft size={13} aria-hidden /> Configurações
          </Link>
        }
      />

      {manager ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MapPin size={15} className="text-muted" aria-hidden /> Nova unidade
            </CardTitle>
            <span className="text-[11.5px] text-muted">Código único por empresa</span>
          </CardHeader>
          <CardBody>
            <CreateUnitForm />
          </CardBody>
        </Card>
      ) : (
        <p className="rounded-lg border border-line bg-surface px-3 py-2 text-[12px] text-muted">
          Seu perfil pode consultar as unidades. Criar, alterar, remover ou vincular membros é restrito a
          proprietário ou administrador.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Star size={15} className="text-muted" aria-hidden /> Unidades cadastradas
          </CardTitle>
          <span className="text-[11.5px] text-muted">{units.length} unidade(s)</span>
        </CardHeader>
        {units.length === 0 ? (
          <EmptyState
            icon={MapPin}
            title="Nenhuma unidade cadastrada"
            description="Cadastre a primeira unidade para organizar filiais e vincular membros da equipe."
          />
        ) : (
          <div className="overflow-x-auto">
            <Table className="min-w-[760px]">
              <THead>
                <TR>
                  <TH>Unidade</TH>
                  <TH>Contato e endereço</TH>
                  <TH>Membros</TH>
                  <TH>Status</TH>
                  {manager ? <TH>Ações</TH> : null}
                </TR>
              </THead>
              <TBody>
                {units.map((unit) => (
                  <TR key={unit.id}>
                    <TD>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-medium text-ink">{unit.name}</p>
                        {unit.isDefault ? <Badge tone="brand">Padrão</Badge> : null}
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-muted">{unit.code}</p>
                    </TD>
                    <TD className="text-[12px] text-muted">
                      <p>{unit.phone ?? "Sem telefone"}</p>
                      <p className="mt-0.5">{locationLine(unit)}</p>
                    </TD>
                    <TD className="text-[12px] tabular-nums">{unit._count.members}</TD>
                    <TD>
                      <Badge tone={unit.active ? "success" : "neutral"}>
                        {unit.active ? "Ativa" : "Inativa"}
                      </Badge>
                    </TD>
                    {manager ? (
                      <TD>
                        <UnitRowActions
                          unit={{
                            id: unit.id,
                            name: unit.name,
                            active: unit.active,
                            isDefault: unit.isDefault,
                          }}
                        />
                      </TD>
                    ) : null}
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users size={15} className="text-muted" aria-hidden /> Membros e unidades
          </CardTitle>
          <span className="text-[11.5px] text-muted">{members.length} membro(s)</span>
        </CardHeader>
        <CardBody className="space-y-2">
          {members.length === 0 ? (
            <p className="text-[12px] text-muted">Nenhum membro na empresa.</p>
          ) : (
            <div className="divide-y divide-line">
              {members.map((member) => {
                const currentUnit = units.find((unit) => unit.id === member.unitId);
                return (
                  <div
                    key={member.id}
                    className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="text-[12.5px] font-medium text-ink">{member.user.name}</p>
                      <p className="text-[11.5px] text-muted">
                        {member.user.email} · {roleLabel[member.role]}
                        {member.jobTitle ? ` · ${member.jobTitle}` : ""}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Unidade atual: {currentUnit ? `${currentUnit.name} (${currentUnit.code})` : "sem vínculo"}
                      </p>
                    </div>
                    {manager ? (
                      <AssignMemberUnitForm
                        membershipId={member.id}
                        unitId={member.unitId}
                        units={unitOptions}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
