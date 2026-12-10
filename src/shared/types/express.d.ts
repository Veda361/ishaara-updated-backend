import type { SessionVerificationResult } from '../../auth/session.service.js';
import type { AgencyRequestContext } from './auth-context.js';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      rawBody?: Buffer;
      auth?: SessionVerificationResult;
      agencyContext?: AgencyRequestContext;
    }
  }
}

export {};
