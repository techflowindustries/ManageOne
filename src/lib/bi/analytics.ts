/**
 * Etapa 7 — funções puras de BI, previsão e narrativa.
 *
 * Sem banco, sem cookies e sem `server-only` para poderem ser testadas
 * diretamente. Todos os números vêm de dados reais; a previsão é uma
 * regressão linear determinística e declara sua confiança.
 */

export type BiInsightSeverity = "critical" | "warning" | "info";

export type BiInsight = {
  id: string;
  severity: BiInsightSeverity;
  title: string;
  description: string;
  href: string;
  linkLabel: string;
  evidence: string;
};

export type BiCopilotItem = {
  id: string;
  priority: "alta" | "media" | "baixa";
  title: string;
  detail: string;
  href: string;
  actionLabel: string;
};

export type BiHistoryPoint = {
  period: string;
  label: string;
  revenueCents: number;
  completedCount: number;
};

export type BiForecastPoint = {
  period: string;
  label: string;
  revenueCents: number;
};

export type BiForecast = {
  method: "regressao_linear";
  horizon: number;
  historyMonths: number;
  trend: "alta" | "queda" | "estavel" | "indefinida";
  trendPercent: number | null;
  confidence: "baixa" | "media" | "alta";
  r2: number;
  points: BiForecastPoint[];
};

export type BiFinanceMetrics = {
  receivableOpenCents: number;
  payableOpenCents: number;
  overdueCount: number;
  overdueCents: number;
  receivedCents: number;
  paidCents: number;
};

export type BiCrmMetrics = {
  openCount: number;
  openValueCents: number;
  wonCount: number;
  wonValueCents: number;
};

export type BiMetrics = {
  revenueCents: number;
  completedCount: number;
  ticketCents: number;
  noShowCount: number;
  noShowRate: number;
  staleQuotes: number;
  staleQuoteValueCents: number;
  lowStock: number;
  openOrders: number;
  overdueOrders: number;
  inactiveCustomers: number;
  newCustomers: number;
  approvedQuotesCount: number;
  approvedQuotesCents: number;
  finance: BiFinanceMetrics | null;
  crm: BiCrmMetrics | null;
};

export type BiSnapshot = {
  generatedAt: string;
  range: { preset: string; label: string; from: string; to: string };
  metrics: BiMetrics;
  history: BiHistoryPoint[];
  forecast: BiForecast;
  insights: BiInsight[];
  copilot: BiCopilotItem[];
  narrative: string;
};

/** Unidades dos indicadores monitorados pelo construtor de automações. */
export const BI_METRIC_UNITS: Record<string, "cents" | "count"> = {
  RECEITA_MES: "cents",
  ORCAMENTOS_PARADOS: "count",
  ESTOQUE_BAIXO: "count",
  ORDENS_ATRASADAS: "count",
  CLIENTES_INATIVOS: "count",
  CONTAS_VENCIDAS: "count",
};

export function formatBrl(cents: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format((Number.isFinite(cents) ? cents : 0) / 100);
}

export function parseMonthKey(period: string): { year: number; month: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return { year, month };
}

export function addMonthsToKey(period: string, delta: number): string {
  const parsed = parseMonthKey(period);
  if (!parsed) throw new Error(`Período inválido: ${period}`);
  const total = parsed.year * 12 + (parsed.month - 1) + delta;
  const year = Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12 + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

export function monthLabelFromKey(period: string): string {
  const parsed = parseMonthKey(period);
  if (!parsed) return period;
  const date = new Date(Date.UTC(parsed.year, parsed.month - 1, 15));
  return new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric", timeZone: "UTC" })
    .format(date)
    .replace(".", "")
    .replace(/^./, (char) => char.toUpperCase());
}

/** Completa meses sem movimento com zero para a previsão não distorcer a série. */
export function fillMonthlyHistory(
  endPeriod: string,
  months: number,
  rows: ReadonlyArray<{ period: string; revenueCents: number; completedCount: number }>,
): BiHistoryPoint[] {
  const map = new Map(rows.map((row) => [row.period, row]));
  const points: BiHistoryPoint[] = [];
  for (let offset = months - 1; offset >= 0; offset -= 1) {
    const period = addMonthsToKey(endPeriod, -offset);
    const row = map.get(period);
    points.push({
      period,
      label: monthLabelFromKey(period),
      revenueCents: row?.revenueCents ?? 0,
      completedCount: row?.completedCount ?? 0,
    });
  }
  return points;
}

type Regression = { slope: number; intercept: number; r2: number };

export function linearRegression(values: readonly number[]): Regression {
  const n = values.length;
  if (n === 0) return { slope: 0, intercept: 0, r2: 0 };
  if (n === 1) return { slope: 0, intercept: values[0]!, r2: 0 };

  const meanX = (n - 1) / 2;
  const meanY = values.reduce((sum, value) => sum + value, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = i - meanX;
    numerator += dx * (values[i]! - meanY);
    denominator += dx * dx;
  }
  const slope = denominator > 0 ? numerator / denominator : 0;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i += 1) {
    const predicted = intercept + slope * i;
    ssRes += (values[i]! - predicted) ** 2;
    ssTot += (values[i]! - meanY) ** 2;
  }
  const r2 = ssTot > 0 ? Math.max(0, Math.min(1, 1 - ssRes / ssTot)) : slope === 0 ? 1 : 0;
  return { slope, intercept, r2 };
}

/**
 * Previsão de receita para os próximos `horizon` meses usando regressão linear
 * sobre a série histórica. Nunca retorna valor negativo. Com menos de 3 pontos
 * a confiança é sempre "baixa"; a UI deve exibir a ressalva metodológica.
 */
export function forecastRevenue(history: readonly BiHistoryPoint[], horizon = 3): BiForecast {
  const safeHorizon = Math.max(1, Math.min(12, Math.trunc(horizon)));
  const values = history.map((point) => Math.max(0, Math.round(point.revenueCents)));
  const n = values.length;
  const lastPeriod = history.at(-1)?.period ?? "";

  if (n === 0 || !lastPeriod) {
    return {
      method: "regressao_linear",
      horizon: safeHorizon,
      historyMonths: 0,
      trend: "indefinida",
      trendPercent: null,
      confidence: "baixa",
      r2: 0,
      points: [],
    };
  }

  const { slope, intercept, r2 } = linearRegression(values);
  const points: BiForecastPoint[] = [];
  for (let step = 0; step < safeHorizon; step += 1) {
    const index = n + step;
    const period = addMonthsToKey(lastPeriod, step + 1);
    points.push({
      period,
      label: monthLabelFromKey(period),
      revenueCents: Math.max(0, Math.round(intercept + slope * index)),
    });
  }

  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  const threshold = Math.max(1, mean * 0.03);
  const trend: BiForecast["trend"] =
    n < 2 ? "indefinida" : slope > threshold ? "alta" : slope < -threshold ? "queda" : "estavel";
  const trendPercent = mean > 0 && n >= 2 ? (slope / mean) * 100 : null;
  const confidence: BiForecast["confidence"] =
    n >= 6 && r2 >= 0.6 ? "alta" : n >= 3 && r2 >= 0.3 ? "media" : "baixa";

  return {
    method: "regressao_linear",
    horizon: safeHorizon,
    historyMonths: n,
    trend,
    trendPercent,
    confidence,
    r2,
    points,
  };
}

export function compareMetric(
  value: number,
  operator: "MAIOR_QUE" | "MENOR_QUE" | "MAIOR_OU_IGUAL" | "MENOR_OU_IGUAL",
  threshold: number,
): boolean {
  switch (operator) {
    case "MAIOR_QUE":
      return value > threshold;
    case "MENOR_QUE":
      return value < threshold;
    case "MAIOR_OU_IGUAL":
      return value >= threshold;
    case "MENOR_OU_IGUAL":
      return value <= threshold;
  }
}

export function buildBiInsights(metrics: BiMetrics, forecast: BiForecast): BiInsight[] {
  const insights: BiInsight[] = [];

  if (metrics.finance && metrics.finance.overdueCount > 0) {
    insights.push({
      id: "finance-overdue",
      severity: "critical",
      title: `${metrics.finance.overdueCount} lançamento${metrics.finance.overdueCount === 1 ? "" : "s"} financeiro${metrics.finance.overdueCount === 1 ? "" : "s"} vencido${metrics.finance.overdueCount === 1 ? "" : "s"}`,
      description: "Contas vencidas e ainda pendentes pressionam o caixa. Priorize a baixa ou a renegociação.",
      href: "/financeiro",
      linkLabel: "Abrir Financeiro",
      evidence: `Valor vencido em aberto: ${formatBrl(metrics.finance.overdueCents)}.`,
    });
  }

  if (metrics.overdueOrders > 0) {
    insights.push({
      id: "overdue-orders",
      severity: "critical",
      title: `${metrics.overdueOrders} ordem${metrics.overdueOrders === 1 ? "" : "s"} de serviço atrasada${metrics.overdueOrders === 1 ? "" : "s"}`,
      description: "O prazo passou e o serviço continua em aberto. Revise prioridade e responsável.",
      href: "/ordens?status=atrasadas",
      linkLabel: "Ver ordens atrasadas",
      evidence: `Ordens abertas na empresa: ${metrics.openOrders}.`,
    });
  }

  if (metrics.staleQuotes > 0) {
    insights.push({
      id: "stale-quotes",
      severity: "warning",
      title: `${metrics.staleQuotes} orçamento${metrics.staleQuotes === 1 ? "" : "s"} sem atualização há mais de 5 dias`,
      description: "Propostas paradas representam receita indefinida. Vale um retorno ao cliente.",
      href: "/orcamentos?status=AGUARDANDO",
      linkLabel: "Revisar propostas",
      evidence: `Valor pendente: ${formatBrl(metrics.staleQuoteValueCents)}.`,
    });
  }

  if (metrics.lowStock > 0) {
    insights.push({
      id: "low-stock",
      severity: metrics.lowStock > 3 ? "critical" : "warning",
      title: `${metrics.lowStock} produto${metrics.lowStock === 1 ? "" : "s"} abaixo do estoque mínimo`,
      description: "Reponha antes de comprometer o atendimento.",
      href: "/estoque?status=baixo",
      linkLabel: "Ver estoque",
      evidence: "Produtos ativos com quantidade menor ou igual ao mínimo definido.",
    });
  }

  if (metrics.noShowRate > 10) {
    insights.push({
      id: "no-show-rate",
      severity: "warning",
      title: `Taxa de faltas em ${metrics.noShowRate.toFixed(1)}% no período`,
      description: "Confirme os próximos horários com antecedência para reduzir o impacto na agenda.",
      href: "/agenda?status=NAO_COMPARECEU",
      linkLabel: "Ver agenda",
      evidence: `${metrics.noShowCount} falta(s) no período analisado.`,
    });
  }

  if (forecast.trend === "queda") {
    insights.push({
      id: "forecast-decline",
      severity: "warning",
      title: "Tendência de queda na receita prevista",
      description: "A série histórica indica retração. Revise mix de serviços, preços e conversão de propostas.",
      href: "/relatorios",
      linkLabel: "Abrir relatórios",
      evidence: `Variação média estimada de ${forecast.trendPercent?.toFixed(1) ?? "0.0"}% ao mês (R² ${forecast.r2.toFixed(2)}).`,
    });
  }

  if (metrics.finance && metrics.finance.payableOpenCents > metrics.finance.receivableOpenCents && metrics.finance.payableOpenCents > 0) {
    insights.push({
      id: "cash-pressure",
      severity: "warning",
      title: "Contas a pagar em aberto superam as contas a receber",
      description: "Acompanhe os vencimentos e antecipe a cobrança dos recebíveis.",
      href: "/financeiro",
      linkLabel: "Abrir Financeiro",
      evidence: `A pagar: ${formatBrl(metrics.finance.payableOpenCents)} · A receber: ${formatBrl(metrics.finance.receivableOpenCents)}.`,
    });
  }

  if (metrics.inactiveCustomers > 0) {
    insights.push({
      id: "inactive-customers",
      severity: "info",
      title: `${metrics.inactiveCustomers} cliente${metrics.inactiveCustomers === 1 ? "" : "s"} sem atendimento recente`,
      description: "Já foram atendidos, mas não retornaram nos últimos 30 dias.",
      href: "/clientes?segmento=retorno",
      linkLabel: "Ver clientes",
      evidence: "Clientes com pelo menos um atendimento e última interação há mais de 30 dias.",
    });
  }

  if (insights.length === 0) {
    insights.push({
      id: "all-clear",
      severity: "info",
      title: "Nenhum alerta crítico nos indicadores atuais",
      description: "Os principais sinais operacionais e financeiros estão dentro do esperado.",
      href: "/inteligencia",
      linkLabel: "Continuar acompanhando",
      evidence: `Receita do período: ${formatBrl(metrics.revenueCents)} em ${metrics.completedCount} atendimento(s) concluído(s).`,
    });
  }

  const order: Record<BiInsightSeverity, number> = { critical: 0, warning: 1, info: 2 };
  return insights.sort((a, b) => order[a.severity] - order[b.severity]);
}

export function buildBiCopilot(metrics: BiMetrics, forecast: BiForecast): BiCopilotItem[] {
  const items: BiCopilotItem[] = [];

  if (metrics.finance && metrics.finance.overdueCount > 0) {
    items.push({
      id: "cobranca",
      priority: "alta",
      title: `Regularize ${metrics.finance.overdueCount} lançamento(s) vencido(s)`,
      detail: `Há ${formatBrl(metrics.finance.overdueCents)} vencidos em aberto. Abra o Financeiro e priorize os de maior valor.`,
      href: "/financeiro",
      actionLabel: "Ver vencidos",
    });
  }

  if (metrics.overdueOrders > 0) {
    items.push({
      id: "ordens",
      priority: "alta",
      title: `Replaneje ${metrics.overdueOrders} ordem(ns) atrasada(s)`,
      detail: "Defina um novo prazo com o cliente ou conclua as ordens de maior prioridade.",
      href: "/ordens?status=atrasadas",
      actionLabel: "Ver ordens atrasadas",
    });
  }

  if (metrics.staleQuotes > 0) {
    items.push({
      id: "propostas",
      priority: "media",
      title: `Faça follow-up de ${metrics.staleQuotes} orçamento(s) parado(s)`,
      detail: `${formatBrl(metrics.staleQuoteValueCents)} em propostas sem atualização há mais de 5 dias.`,
      href: "/orcamentos?status=AGUARDANDO",
      actionLabel: "Revisar propostas",
    });
  }

  if (metrics.lowStock > 0) {
    items.push({
      id: "estoque",
      priority: metrics.lowStock > 3 ? "alta" : "media",
      title: `Reponha ${metrics.lowStock} produto(s) abaixo do mínimo`,
      detail: "Use Compras ou Estoque para registrar a reposição antes de faltar.",
      href: "/estoque?status=baixo",
      actionLabel: "Ver estoque baixo",
    });
  }

  if (metrics.inactiveCustomers > 0) {
    items.push({
      id: "clientes",
      priority: "baixa",
      title: `Reative ${metrics.inactiveCustomers} cliente(s) inativo(s)`,
      detail: "Clientes com atendimento anterior e mais de 30 dias sem interação.",
      href: "/clientes?segmento=retorno",
      actionLabel: "Ver clientes",
    });
  }

  if (forecast.trend === "queda") {
    items.push({
      id: "previsao",
      priority: "media",
      title: "Revise a trajetória de receita",
      detail: `A projeção indica queda média de ${Math.abs(forecast.trendPercent ?? 0).toFixed(1)}% ao mês. Compare serviços e conversão de propostas.`,
      href: "/relatorios",
      actionLabel: "Abrir relatórios",
    });
  }

  if (items.length === 0) {
    items.push({
      id: "rotina",
      priority: "baixa",
      title: "Manter acompanhamento da rotina",
      detail: "Sem alertas prioritários agora. Acompanhe a evolução da receita prevista e dos orçamentos em aberto.",
      href: "/relatorios",
      actionLabel: "Ver relatórios",
    });
  }

  const order = { alta: 0, media: 1, baixa: 2 } as const;
  return items.sort((a, b) => order[a.priority] - order[b.priority]);
}

export function buildBiNarrative(
  metrics: BiMetrics,
  forecast: BiForecast,
  insights: readonly BiInsight[],
): string {
  const parts: string[] = [];

  if (metrics.completedCount === 0 && metrics.revenueCents === 0) {
    parts.push("Não houve atendimentos concluídos no período selecionado, portanto a receita registrada é zero.");
  } else {
    parts.push(
      `No período, foram concluídos ${metrics.completedCount} atendimento(s), gerando ${formatBrl(metrics.revenueCents)} de receita, com ticket médio de ${formatBrl(metrics.ticketCents)}.`,
    );
  }

  if (metrics.finance) {
    parts.push(
      `O Financeiro registra ${formatBrl(metrics.finance.receivedCents)} recebidos e ${formatBrl(metrics.finance.paidCents)} pagos no período; seguem em aberto ${formatBrl(metrics.finance.receivableOpenCents)} a receber e ${formatBrl(metrics.finance.payableOpenCents)} a pagar.`,
    );
  }

  if (metrics.crm) {
    parts.push(
      `O CRM tem ${metrics.crm.openCount} oportunidade(s) aberta(s), somando ${formatBrl(metrics.crm.openValueCents)}, e ${metrics.crm.wonCount} ganha(s) no período.`,
    );
  }

  if (forecast.points.length > 0) {
    const first = forecast.points[0]!;
    const last = forecast.points.at(-1)!;
    const trendText =
      forecast.trend === "alta"
        ? "tendência de alta"
        : forecast.trend === "queda"
          ? "tendência de queda"
          : forecast.trend === "estavel"
            ? "tendência estável"
            : "tendência indefinida";
    parts.push(
      `A projeção estatística (regressão linear sobre ${forecast.historyMonths} mês(es), confiança ${forecast.confidence}) aponta ${trendText} para a receita: ${formatBrl(first.revenueCents)} em ${first.label} e ${formatBrl(last.revenueCents)} em ${last.label}.`,
    );
  }

  const criticalCount = insights.filter((insight) => insight.severity === "critical").length;
  const warningCount = insights.filter((insight) => insight.severity === "warning").length;
  if (criticalCount > 0 || warningCount > 0) {
    parts.push(
      `Foram identificados ${criticalCount} alerta(s) crítico(s) e ${warningCount} de atenção; as prioridades estão listadas no copiloto abaixo.`,
    );
  } else {
    parts.push("Não há alertas críticos ou de atenção nos indicadores analisados.");
  }

  return parts.join(" ");
}
