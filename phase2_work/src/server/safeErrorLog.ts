/** Fixed operational failure events. Never accept error objects or request data. */
const failureEvents = {
  translation_fallback: 'warn',
  firestore_health_failure: 'warn',
  auth_health_failure: 'warn',
  adult_consent_check_failure: 'error',
  audit_log_write_failure: 'error',
  smart_audit_image_failure: 'error',
  smart_audit_failure: 'error',
  dating_readiness_failure: 'error',
  daily_coach_failure: 'error',
  server_start_failure: 'error',
  feedback_storage_failure: 'warn',
  device_token_storage_failure: 'error',
  audit_log_read_failure: 'error',
  account_deletion_limit_failure: 'error',
  account_logout_failure: 'error',
  account_status_read_failure: 'error',
  date_availability_create_failure: 'error',
  date_availability_delete_failure: 'error',
  date_availability_read_failure: 'error',
  date_connections_failure: 'error',
  date_ideas_failure: 'error',
  date_plan_create_failure: 'error',
  date_plan_delete_failure: 'error',
  date_plans_read_failure: 'error',
  billing_checkout_failure: 'error',
  compliance_audit_query_failure: 'error',
  compliance_audit_read_failure: 'error',
  compliance_audit_export_failure: 'error',
  verification_purge_item_skipped: 'warn',
  verification_purge_item_delete_failed: 'warn',
  verification_purge_item_receipt_failed: 'error',
  verification_deletion_hold_failure: 'error',
  account_age_update_failure: 'error',
  consent_update_failure: 'error',
  art9_cascade_purge_log_failure: 'warn',
  consent_revoke_failure: 'error',
  consent_purpose_update_failure: 'error',
  consent_status_read_failure: 'error',
  account_export_auth_read_failure: 'error',
  account_export_failure: 'error',
  report_message_snapshot_failure: 'warn',
  report_risk_evaluation_failure: 'warn',
  report_submission_failure: 'error',
  block_risk_evaluation_failure: 'warn',
  block_submission_failure: 'error',
  unclassified_failure: 'error',
} as const;
export type SafeFailureEvent = keyof typeof failureEvents;

export function logSafeFailure(event: SafeFailureEvent): void {
  // Enforce the allowlist at runtime as well: JS callers must not inject labels.
  const safeEvent = typeof event === 'string' && Object.hasOwn(failureEvents, event)
    ? event : 'unclassified_failure';
  const level = failureEvents[safeEvent];
  console[level](JSON.stringify({ level: level === 'warn' ? 'WARN' : 'ERROR', event: safeEvent }));
}
