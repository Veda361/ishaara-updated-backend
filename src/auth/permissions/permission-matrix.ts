import {
  AGENCY_ROLES,
  GLOBAL_ROLES,
  type AgencyRole,
  type GlobalRole,
} from '../../shared/constants/roles.js';

export type Permission =
  | 'passenger:search_journeys'
  | 'passenger:request_booking'
  | 'passenger:trigger_sos'
  | 'driver:publish_journey'
  | 'driver:manage_requests'
  | 'driver:update_location'
  | 'agency:manage_profile'
  | 'agency:invite_drivers'
  | 'agency:approve_drivers'
  | 'agency:manage_fleet'
  | 'agency:configure_policies'
  | 'agency:view_settlements'
  | 'agency:monitor_sos';

const GLOBAL_ROLE_PERMISSIONS: Record<GlobalRole, readonly Permission[]> = {
  [GLOBAL_ROLES.PASSENGER]: [
    'passenger:search_journeys',
    'passenger:request_booking',
    'passenger:trigger_sos',
  ],
  [GLOBAL_ROLES.INDIVIDUAL_DRIVER]: [
    'driver:publish_journey',
    'driver:manage_requests',
    'driver:update_location',
  ],
};

const AGENCY_ROLE_PERMISSIONS: Record<AgencyRole, readonly Permission[]> = {
  [AGENCY_ROLES.AGENCY_OWNER]: [
    'agency:manage_profile',
    'agency:invite_drivers',
    'agency:approve_drivers',
    'agency:manage_fleet',
    'agency:configure_policies',
    'agency:view_settlements',
    'agency:monitor_sos',
  ],
  [AGENCY_ROLES.AGENCY_MANAGER]: [
    'agency:invite_drivers',
    'agency:manage_fleet',
    'agency:monitor_sos',
  ],
  [AGENCY_ROLES.AGENCY_DRIVER]: [
    'driver:publish_journey',
    'driver:manage_requests',
    'driver:update_location',
  ],
};

export function hasGlobalPermission(role: GlobalRole, permission: Permission): boolean {
  return GLOBAL_ROLE_PERMISSIONS[role].includes(permission);
}

export function hasAgencyPermission(role: AgencyRole, permission: Permission): boolean {
  return AGENCY_ROLE_PERMISSIONS[role].includes(permission);
}
