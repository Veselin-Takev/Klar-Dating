export type AgentAction = 'read_profile' | 'suggest_icebreaker' | 'coach_reply' | 'moderate' | string;

export interface AgentPrincipal {
  id?: string;
  uid?: string;
  tenantId?: string;
  role?: string;
  roles?: string[];
  allowedActions?: AgentAction[];
}

export function assertAgentActionAllowed(
  principal: AgentPrincipal,
  action: AgentAction,
  context?: { risk?: string; humanApproved?: boolean },
): void {
  const actorId = principal?.id || principal?.uid;
  if (!principal || !actorId) {
    throw new Error('RBAC_DENIED: missing principal');
  }
  if (Array.isArray(principal.allowedActions) && !principal.allowedActions.includes(action)) {
    throw new Error(`RBAC_DENIED: action ${action} is not permitted`);
  }
  if (context?.risk === 'high' && context.humanApproved !== true) {
    throw new Error('RBAC_DENIED: high-risk action requires explicit human approval');
  }
}
