import type { AgencyRole } from '../constants/roles.js';

export interface AgencyRequestContext {
  agencyId: string;
  membershipId: string;
  role: AgencyRole;
}

