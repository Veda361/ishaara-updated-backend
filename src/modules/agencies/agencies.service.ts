import { ForbiddenError, NotFoundError } from '../../shared/errors/app-error.js';
import {
  buildAgencySlug,
  prismaAgenciesRepository,
  type AgenciesRepository,
} from './agencies.repository.js';
import type {
  CreateAgencyInput,
  SubmitAgencyDocumentInput,
  UpdateAgencyInput,
} from './agencies.schema.js';
import type { AgencyVerificationView, AgencyView } from './agencies.types.js';

export class AgenciesService {
  constructor(private readonly repo: AgenciesRepository = prismaAgenciesRepository) {}

  async registerAgency(params: {
    ownerUserId: string;
    input: CreateAgencyInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyView> {
    const slug = buildAgencySlug(params.input.name);
    return this.repo.createAgencyWithOwner({
      ownerUserId: params.ownerUserId,
      slug,
      input: params.input,
      ...(params.requestId ? { requestId: params.requestId } : {}),
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
    });
  }

  async getAgencyDetails(agencyId: string): Promise<AgencyView> {
    const agency = await this.repo.findById(agencyId);
    if (!agency) {
      throw new NotFoundError('Agency not found', 'AGENCY_NOT_FOUND');
    }
    return agency;
  }

  async updateAgencyDetails(params: {
    agencyId: string;
    actorUserId: string;
    input: UpdateAgencyInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyView> {
    const updated = await this.repo.updateAgency(params);
    if (!updated) {
      throw new NotFoundError('Agency not found', 'AGENCY_NOT_FOUND');
    }
    return updated;
  }

  async getAgencyVerification(agencyId: string): Promise<AgencyVerificationView> {
    const view = await this.repo.getVerificationView(agencyId);
    if (!view) {
      throw new NotFoundError('Agency not found', 'AGENCY_NOT_FOUND');
    }
    return view;
  }

  async submitAgencyDocument(params: {
    agencyId: string;
    actorUserId: string;
    input: SubmitAgencyDocumentInput;
    requestId?: string;
    ipAddress?: string;
  }): Promise<AgencyVerificationView> {
    const ready = await this.repo.isStorageObjectReadyForUser(
      params.actorUserId,
      params.input.storageObjectId,
    );
    if (!ready) {
      throw new ForbiddenError(
        'Storage object is invalid, not uploaded, already linked, or owned by another user',
        'INVALID_STORAGE_OBJECT',
      );
    }

    return this.repo.submitAgencyDocument(params);
  }
}

export const agenciesService = new AgenciesService();
