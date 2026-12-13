"use client";

import { AlertCircle, CheckCircle2, Clock3 } from "lucide-react";
import type { BillingState } from "@/app/(app)/assinatura/billing-actions";

/** Feedback único das ações de cobrança. */
export function BillingFeedback({ state }: { state: BillingState }) {
  if (state.error) {
    return (
      <p className="flex items-start gap-1.5 text-[12px] text-danger" role="alert">
        <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden /> {state.error}
      </p>
    );
  }
  if (state.success) {
    return (
      <p className="flex items-start gap-1.5 text-[12px] text-success" role="status">
        <CheckCircle2 size={13} className="mt-0.5 shrink-0" aria-hidden /> {state.success}
      </p>
    );
  }
  if (state.info) {
    return (
      <p className="flex items-start gap-1.5 text-[12px] text-muted" role="status">
        <Clock3 size={13} className="mt-0.5 shrink-0" aria-hidden /> {state.info}
      </p>
    );
  }
  return null;
}
