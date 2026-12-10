export interface DocumentVerificationRequest {
  userId: string;
  documentType: 'DRIVING_LICENCE' | 'VEHICLE_RC' | 'IDENTITY';
  referenceCode: string;
}

export interface DocumentVerificationResult {
  verified: boolean;
  providerReferenceId: string;
}

export interface DocumentVerificationProvider {
  readonly name: string;
  verifyDocument(input: DocumentVerificationRequest): Promise<DocumentVerificationResult>;
}

export class DisabledDocumentVerificationProvider implements DocumentVerificationProvider {
  public readonly name = 'disabled';

  verifyDocument(_input: DocumentVerificationRequest): Promise<DocumentVerificationResult> {
    return Promise.reject(
      new Error(
        'Document verification provider is disabled. Configure DOCUMENT_VERIFICATION_PROVIDER and DigiLocker credentials.',
      ),
    );
  }
}

