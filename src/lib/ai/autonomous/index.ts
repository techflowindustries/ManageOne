/**
 * Barrel público da Etapa 3 — Manage One Autonomous Operations.
 */
export * from "@/lib/ai/autonomous/types";
export {
  computeParametersHash,
  evaluateEffectiveRisk,
  evaluateOperationPolicy,
  hasTenantModuleAccess,
  isForbiddenAutonomousOperation,
  isWithinScheduleWindow,
} from "@/lib/ai/autonomous/policy";
export {
  OperationRegistry,
  createDefaultOperationRegistry,
  defaultOperationRegistry,
  type AutonomousOperationDefinition,
} from "@/lib/ai/autonomous/operations";
export { buildAutonomousTaskPlan } from "@/lib/ai/autonomous/planner";
export {
  createApprovalRequest,
  validateAndApproveRequest,
  rejectApprovalRequest,
} from "@/lib/ai/autonomous/approvals";
export {
  computeNextRunAt,
  buildScheduleIdempotencyKey,
} from "@/lib/ai/autonomous/scheduler";
export {
  recordAutonomousAudit,
  notifyAutonomousEvent,
} from "@/lib/ai/autonomous/audit";
export {
  ManageOneAutonomousOperationsEngine,
  autonomousOperationsEngine,
} from "@/lib/ai/autonomous/engine";
