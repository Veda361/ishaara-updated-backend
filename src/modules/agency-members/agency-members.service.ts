import { NotFoundError } from '../../shared/errors/app-error.js';
import {
  prismaAgencyMembersRepository,
  type AgencyMembersRepository,
} from './agency-members.repository.js';
import type {
  ReviewAgencyDriverInput,
  UpdateAgencyMembershipInput,
} from './agency-members.schema.js';
import type {
  AgencyDriverListItemView,
  AgencyDriverRecordView,
  AgencyMemberView,
} from './agency-members.types.js';

export class AgencyMembersService {
  constructor(private readonly repo: AgencyMembersRepository = prismaAgencyMembersRepository) {}

  async listMembers(agencyId: string): Promise<AgencyMemberView[]> {
    return this.repo.listByAgency(agencyId);
  }

  async listDrivers(agencyId: string): Promise<AgencyDriverListItemView[]> {
    const listDriversRepo =
      this.repo.listDriversByAgency ?? prismaAgencyMembersRepository.listDriversByAgency;
    if (!listDriversRepo) {
      return [];
    }
    return listDriversRepo(agencyId);
  }

  async updateMember(params: {
    agencyId: string;
    membershipId: string;
    actorUserId: string;
    input: UpdateAgencyMembershipInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyMemberView> {
    const updated = await this.repo.updateMembership(params);
    if (!updated) {
      throw new NotFoundError('Agency membership not found', 'MEMBERSHIP_NOT_FOUND');
    }
    return updated;
  }

  async revokeMember(params: {
    agencyId: string;
    membershipId: string;
    actorUserId: string;
    reason?: string;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyMemberView> {
    const revoked = await this.repo.revokeMembership(params);
    if (!revoked) {
      throw new NotFoundError('Agency membership not found', 'MEMBERSHIP_NOT_FOUND');
    }
    return revoked;
  }

  async reviewDriver(params: {
    agencyId: string;
    driverProfileId: string;
    actorUserId: string;
    input: ReviewAgencyDriverInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyDriverRecordView> {
    const reviewed = await this.repo.reviewAgencyDriver(params);
    if (!reviewed) {
      throw new NotFoundError('Agency driver not found', 'AGENCY_DRIVER_NOT_FOUND');
    }
    return reviewed;
  }
}

export const agencyMembersService = new AgencyMembersService();
