export const GLOBAL_ROLES = {
  PASSENGER: 'PASSENGER',
  INDIVIDUAL_DRIVER: 'INDIVIDUAL_DRIVER',
} as const;

export type GlobalRole = (typeof GLOBAL_ROLES)[keyof typeof GLOBAL_ROLES];

export const AGENCY_ROLES = {
  AGENCY_OWNER: 'AGENCY_OWNER',
  AGENCY_MANAGER: 'AGENCY_MANAGER',
  AGENCY_DRIVER: 'AGENCY_DRIVER',
} as const;

export type AgencyRole = (typeof AGENCY_ROLES)[keyof typeof AGENCY_ROLES];

export const DRIVER_CATEGORIES = {
  INDIVIDUAL: 'INDIVIDUAL',
  AGENCY: 'AGENCY',
} as const;

export type DriverCategory = (typeof DRIVER_CATEGORIES)[keyof typeof DRIVER_CATEGORIES];

