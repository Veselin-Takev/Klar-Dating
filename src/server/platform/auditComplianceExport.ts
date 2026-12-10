export interface AnonymizedComplianceRecord {
  auditId: string;
  legalBasis: string;
  receivedAtLocal: string;
  contract: string;
  cancellationType: string;
  statutoryConfirmationStatus: string;
  processingStatus: string;
  integrityHash: string;
}
