import type { Metadata } from "next";
import { Building2, IdCard, Users } from "lucide-react";
import { requireManager } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader, StatTile } from "@/components/ui/page-header";
import { formatCurrency, formatDate, toDateKey } from "@/lib/format";
import { employeeContractTypeLabel, roleLabel } from "@/lib/labels";
import { DepartmentForm, EmployeeProfileForm, PositionForm } from "./hr-forms";

export const metadata: Metadata = { title: "RH" };

export default async function HrPage() {
  const session = await requireManager();
  const companyId = session.membership.companyId;

  const [departments, positions, memberships] = await Promise.all([
    db.department.findMany({ where: { companyId }, orderBy: { name: "asc" }, select: { id: true, name: true, active: true } }),
    db.position.findMany({
      where: { companyId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, departmentId: true, description: true, active: true, department: { select: { name: true } } },
    }),
    db.membership.findMany({
      where: { companyId },
      orderBy: [{ active: "desc" }, { createdAt: "asc" }],
      take: 500,
      select: {
        userId: true,
        role: true,
        active: true,
        jobTitle: true,
        user: { select: { name: true, email: true } },
        employeeProfile: {
          select: {
            departmentId: true,
            positionId: true,
            admissionDate: true,
            terminationDate: true,
            contractType: true,
            salaryCents: true,
            notes: true,
          },
        },
      },
    }),
  ]);

  const activeMembers = memberships.filter((membership) => membership.active);
  const withProfile = memberships.filter((membership) => membership.employeeProfile);
  const totalPayrollCents = withProfile.reduce(
    (sum, membership) =>
      membership.employeeProfile?.terminationDate ? sum : sum + (membership.employeeProfile?.salaryCents ?? 0),
    0,
  );
  const activeDepartments = departments.filter((department) => department.active);
  const activePositions = positions.filter((position) => position.active);
  const departmentOptions = activeDepartments.map((department) => ({ id: department.id, name: department.name }));
  const positionOptions = activePositions.map((position) => ({ id: position.id, name: position.name }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="RH"
        description="Departamentos, cargos e dados dos colaboradores. Visível apenas para gestores."
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Colaboradores ativos" value={String(activeMembers.length)} tone="brand" />
        <StatTile label="Perfis preenchidos" value={`${withProfile.length}/${memberships.length}`} />
        <StatTile label="Departamentos" value={String(activeDepartments.length)} hint={`${activePositions.length} cargo(s)`} />
        <StatTile label="Folha ativa (referência)" value={formatCurrency(totalPayrollCents)} tone="warning" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 size={15} className="text-muted" aria-hidden /> Departamentos
            </CardTitle>
          </CardHeader>
          <CardBody className="space-y-4">
            <DepartmentForm />
            {departments.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {departments.map((department) => (
                  <Badge key={department.id} tone={department.active ? "navy" : "neutral"}>
                    {department.name}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-muted">Nenhum departamento cadastrado.</p>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Cargos</CardTitle>
          </CardHeader>
          <CardBody className="space-y-4">
            <PositionForm departments={departmentOptions} />
            {positions.length === 0 ? (
              <p className="text-[12px] text-muted">Nenhum cargo cadastrado.</p>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line text-[12px]">
                {positions.map((position) => (
                  <li key={position.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <span className="font-medium text-ink">{position.name}</span>
                    <span className="text-muted">{position.department?.name ?? "Sem departamento"}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users size={15} className="text-muted" aria-hidden /> Colaboradores
          </CardTitle>
        </CardHeader>
        {memberships.length === 0 ? (
          <EmptyState icon={IdCard} title="Nenhum colaborador" description="Convide membros em Equipe para gerenciar o RH." />
        ) : (
          <CardBody className="space-y-2.5">
            {memberships.map((membership) => {
              const profile = membership.employeeProfile;
              return (
                <details key={membership.userId} className="rounded-lg border border-line">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2.5 text-[12.5px]">
                    <span className="font-medium text-ink">{membership.user.name}</span>
                    <span className="text-[11px] text-muted">{membership.user.email}</span>
                    <Badge tone={membership.active ? "success" : "neutral"}>
                      {membership.active ? roleLabel[membership.role] : "Inativo"}
                    </Badge>
                    {profile ? (
                      <span className="ml-auto text-[11px] text-muted">
                        {employeeContractTypeLabel[profile.contractType]}
                        {profile.salaryCents !== null ? ` · ${formatCurrency(profile.salaryCents)}` : ""}
                        {profile.terminationDate ? ` · desligado em ${formatDate(profile.terminationDate)}` : ""}
                      </span>
                    ) : (
                      <span className="ml-auto text-[11px] text-muted">Perfil de RH não preenchido</span>
                    )}
                  </summary>
                  <div className="border-t border-line px-3 py-3">
                    <EmployeeProfileForm
                      userId={membership.userId}
                      departments={departmentOptions}
                      positions={positionOptions}
                      defaults={{
                        departmentId: profile?.departmentId ?? "",
                        positionId: profile?.positionId ?? "",
                        admissionDate: profile?.admissionDate ? toDateKey(profile.admissionDate) : "",
                        terminationDate: profile?.terminationDate ? toDateKey(profile.terminationDate) : "",
                        contractType: profile?.contractType ?? "CLT",
                        salaryCents: profile?.salaryCents ?? null,
                        notes: profile?.notes ?? "",
                      }}
                    />
                  </div>
                </details>
              );
            })}
          </CardBody>
        )}
      </Card>
    </div>
  );
}
