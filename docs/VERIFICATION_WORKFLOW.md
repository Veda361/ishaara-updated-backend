# Verification Workflow Architecture

## Lifecycle States (`WorkflowVerificationStatus`)

- `NOT_SUBMITTED`
- `PENDING_REVIEW`
- `UNDER_REVIEW`
- `APPROVED`
- `REJECTED`
- `RESUBMISSION_REQUIRED`
- `SUSPENDED`

## State Transition Matrix

```mermaid
stateDiagram-v2
    [*] --> NOT_SUBMITTED
    NOT_SUBMITTED --> PENDING_REVIEW: Documents submitted
    PENDING_REVIEW --> UNDER_REVIEW: Reviewer starts review
    PENDING_REVIEW --> APPROVED: Approved
    PENDING_REVIEW --> REJECTED: Rejected with reason
    PENDING_REVIEW --> RESUBMISSION_REQUIRED: Resubmission requested
    UNDER_REVIEW --> APPROVED: Approved
    UNDER_REVIEW --> REJECTED: Rejected with reason
    UNDER_REVIEW --> RESUBMISSION_REQUIRED: Resubmission requested
    RESUBMISSION_REQUIRED --> PENDING_REVIEW: Applicant resubmits
    REJECTED --> PENDING_REVIEW: Applicant resubmits
    APPROVED --> SUSPENDED: Suspended with reason
    SUSPENDED --> UNDER_REVIEW: Re-review started
    SUSPENDED --> APPROVED: Reinstated
```

## Security & Integrity Guarantees

- **Upload != Verification:** Confirming a file upload only marks `StorageObject.uploadStatus = UPLOADED`. Verification requires explicit submission into a `VerificationCase` and an authorized reviewer decision.
- **Reviewer Authorization:** Review endpoints (`/api/v1/verification/cases/:caseId/*`) require `requirePlatformReviewer` (`User.isPlatformReviewer === true`, server-managed DB flag).
- **Auditability:** Every transition writes a `VerificationReviewHistory` entry and an `AuditLog` entry, plus enqueues a `VERIFICATION_STATUS` email notification job.
- **External KYC Providers:** `DocumentVerificationProvider` remains abstracted (`DisabledDocumentVerificationProvider`) until DigiLocker/KYC credentials are supplied.
