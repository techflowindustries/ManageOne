import {
  ArrowUpRight,
  Boxes,
  CalendarDays,
  ClipboardList,
  FileText,
  LayoutDashboard,
  Sparkles,
  Users,
} from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Prévia ILUSTRATIVA da interface. Os valores são exemplos de demonstração
 * e estão identificados como tal — não são dados reais de nenhuma empresa.
 */
export function DashboardPreview({ className }: { className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0d2340] shadow-[0_40px_80px_-40px_rgba(4,14,30,0.85)]">
        {/* Barra da janela */}
        <div className="flex items-center gap-1.5 border-b border-white/10 bg-[#0a1c33] px-3 py-2">
          <span className="h-2 w-2 rounded-full bg-white/20" />
          <span className="h-2 w-2 rounded-full bg-white/20" />
          <span className="h-2 w-2 rounded-full bg-white/20" />
          <span className="ml-2 truncate rounded bg-white/5 px-2 py-0.5 text-[9.5px] text-white/45">
            app.manageone.com.br/painel
          </span>
          <span className="ml-auto rounded bg-accent/15 px-1.5 py-0.5 text-[8.5px] font-semibold uppercase tracking-wide text-accent">
            prévia
          </span>
        </div>

        <div className="flex">
          {/* Rail lateral */}
          <div className="hidden w-11 shrink-0 flex-col items-center gap-3 border-r border-white/8 bg-[#0b1e36] py-3 sm:flex">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-white/10 text-[9px] font-bold text-white">
              G
            </span>
            <span className="mt-1 h-px w-5 bg-white/10" />
            <LayoutDashboard size={13} className="text-white" aria-hidden />
            <CalendarDays size={13} className="text-white/35" aria-hidden />
            <Users size={13} className="text-white/35" aria-hidden />
            <FileText size={13} className="text-white/35" aria-hidden />
            <Boxes size={13} className="text-white/35" aria-hidden />
            <ClipboardList size={13} className="text-white/35" aria-hidden />
            <Sparkles size={13} className="mt-auto text-accent" aria-hidden />
          </div>

          {/* Conteúdo */}
          <div className="min-w-0 flex-1 bg-[#f7f9fc] p-3 sm:p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] text-slate-500">Terça-feira, 12 de dezembro</p>
                <p className="text-[13px] font-semibold text-[#0b1b33]">Visão geral da empresa</p>
              </div>
              <span className="hidden rounded-md bg-[#0b1b33] px-2 py-1 text-[9px] font-medium text-white sm:inline-flex">
                + Novo agendamento
              </span>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              {[
                { label: "Agenda de hoje", value: "—", hint: "3 confirmados" },
                { label: "Orçamentos abertos", value: "—", hint: "1 aguardando" },
                { label: "Estoque em alerta", value: "—", hint: "revisar itens" },
              ].map((item) => (
                <div key={item.label} className="rounded-lg border border-[#e4eaf3] bg-white p-2">
                  <p className="truncate text-[8.5px] font-medium uppercase tracking-wide text-slate-400">{item.label}</p>
                  <p className="mt-1 text-[15px] font-semibold leading-none text-[#0b1b33]">{item.value}</p>
                  <p className="mt-1 truncate text-[8.5px] text-slate-400">{item.hint}</p>
                </div>
              ))}
            </div>

            <div className="mt-2 grid gap-2 sm:grid-cols-[1.15fr_1fr]">
              <div className="rounded-lg border border-[#e4eaf3] bg-white p-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-[9.5px] font-semibold text-[#0b1b33]">Agenda de hoje</p>
                  <span className="text-[8px] text-slate-400">ver tudo</span>
                </div>
                <div className="mt-2 space-y-1.5">
                  {[
                    { time: "09:00", title: "Atendimento", meta: "Confirmado" },
                    { time: "10:30", title: "Retorno", meta: "Agendado" },
                    { time: "14:00", title: "Serviço", meta: "Confirmado" },
                  ].map((row) => (
                    <div key={row.time} className="flex items-center gap-2 rounded-md bg-[#f8fafd] px-2 py-1.5">
                      <span className="w-8 shrink-0 text-[8.5px] font-semibold text-slate-500">{row.time}</span>
                      <span className="h-6 w-0.5 rounded bg-brand/60" />
                      <span className="min-w-0 flex-1 truncate text-[9px] font-medium text-[#0b1b33]">{row.title}</span>
                      <span className="rounded bg-white px-1 py-0.5 text-[7.5px] font-medium text-slate-500 ring-1 ring-[#e4eaf3]">
                        {row.meta}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-[#e4eaf3] bg-white p-2.5">
                <p className="text-[9.5px] font-semibold text-[#0b1b33]">Recorrência</p>
                <p className="text-[8px] text-slate-400">Últimos 6 meses</p>
                <div className="mt-2 flex h-14 items-end gap-1.5">
                  {[38, 52, 44, 66, 58, 78].map((height, index) => (
                    <span
                      key={index}
                      className="flex-1 rounded-sm bg-brand/15"
                      style={{ height: `${height}%` }}
                    >
                      <span className="block h-full w-full rounded-sm bg-brand/40" style={{ height: "45%" }} />
                    </span>
                  ))}
                </div>
                <div className="mt-1 flex justify-between text-[7px] text-slate-400">
                  <span>jul</span>
                  <span>dez</span>
                </div>
              </div>
            </div>

            <div className="mt-2 flex items-center gap-2 rounded-lg border border-[#f0dfd3] bg-[#fdf6f1] px-2.5 py-2">
              <Sparkles size={11} className="shrink-0 text-accent" aria-hidden />
              <p className="min-w-0 flex-1 truncate text-[8.5px] text-[#7a4a2c]">
                3 orçamentos sem resposta há mais de 5 dias. Revise as propostas.
              </p>
              <ArrowUpRight size={10} className="shrink-0 text-accent" aria-hidden />
            </div>
          </div>
        </div>
      </div>

      <p className="mt-3 text-center text-[11px] text-white/45">
        Prévia ilustrativa da interface, com dados de exemplo.
      </p>
    </div>
  );
}
