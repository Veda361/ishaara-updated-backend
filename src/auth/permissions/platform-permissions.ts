import { PlatformRole } from '../../generated/prisma/enums.js';

export type PlatformPermission =
  | 'platform:overview:read'
  | 'platform:users:read'
  | 'platform:users:manage'
  | 'platform:agencies:read'
  | 'platform:agencies:manage'
  | 'platform:drivers:read'
  | 'platform:vehicles:read'
  | 'platform:journeys:read'
  | 'platform:bookings:read'
  | 'platform:bookings:review'
  | 'platform:verification:review'
  | 'platform:moderation:read'
  | 'platform:moderation:manage'
  | 'platform:support:read'
  | 'platform:support:manage'
  | 'platform:support:notes'
  | 'platform:sos:read'
  | 'platform:sos:manage'
  | 'platform:finance:read'
  | 'platform:reconciliation:run'
  | 'platform:reconciliation:resolve'
  | 'platform:security:read'
  | 'platform:security:manage'
  | 'platform:audit:read'
  | 'platform:analytics:read'
  | 'platform:observability:read'
  | 'platform:flags:read'
  | 'platform:flags:manage'
  | 'platform:roles:manage';

export const ALL_PLATFORM_PERMISSIONS: readonly PlatformPermission[] = [
  'platform:overview:read',
  'platform:users:read',
  'platform:users:manage',
  'platform:agencies:read',
  'platform:agencies:manage',
  'platform:drivers:read',
  'platform:vehicles:read',
  'platform:journeys:read',
  'platform:bookings:read',
  'platform:bookings:review',
  'platform:verification:review',
  'platform:moderation:read',
  'platform:moderation:manage',
  'platform:support:read',
  'platform:support:manage',
  'platform:support:notes',
  'platform:sos:read',
  'platform:sos:manage',
  'platform:finance:read',
  'platform:reconciliation:run',
  'platform:reconciliation:resolve',
  'platform:security:read',
  'platform:security:manage',
  'platform:audit:read',
  'platform:analytics:read',
  'platform:observability:read',
  'platform:flags:read',
  'platform:flags:manage',
  'platform:roles:manage',
];

export const PLATFORM_ROLE_DEFAULT_PERMISSIONS: Record<
  PlatformRole,
  readonly PlatformPermission[]
> = {
  [PlatformRole.PLATFORM_ADMIN]: [
    'platform:overview:read',
    'platform:users:read',
    'platform:users:manage',
    'platform:agencies:read',
    'platform:agencies:manage',
    'platform:drivers:read',
    'platform:vehicles:read',
    'platform:journeys:read',
    'platform:bookings:read',
    'platform:bookings:review',
    'platform:verification:review',
    'platform:moderation:read',
    'platform:moderation:manage',
    'platform:support:read',
    'platform:support:manage',
    'platform:support:notes',
    'platform:sos:read',
    'platform:sos:manage',
    'platform:finance:read',
    'platform:security:read',
    'platform:audit:read',
    'platform:analytics:read',
    'platform:observability:read',
    'platform:flags:read',
    'platform:flags:manage',
    'platform:roles:manage',
  ],
  [PlatformRole.PLATFORM_REVIEWER]: [
    'platform:overview:read',
    'platform:drivers:read',
    'platform:agencies:read',
    'platform:vehicles:read',
    'platform:verification:review',
    'platform:moderation:read',
    'platform:moderation:manage',
    'platform:support:read',
    'platform:support:manage',
    'platform:support:notes',
    'platform:sos:read',
    'platform:sos:manage',
  ],
  [PlatformRole.SUPPORT_AGENT]: [
    'platform:support:read',
    'platform:support:manage',
    'platform:support:notes',
    'platform:sos:read',
    'platform:sos:manage',
    'platform:bookings:read',
    'platform:moderation:read',
  ],
  [PlatformRole.FINANCE_OPERATOR]: [
    'platform:overview:read',
    'platform:finance:read',
    'platform:reconciliation:run',
    'platform:reconciliation:resolve',
    'platform:bookings:read',
    'platform:analytics:read',
  ],
  [PlatformRole.SECURITY_OPERATOR]: [
    'platform:overview:read',
    'platform:security:read',
    'platform:security:manage',
    'platform:audit:read',
    'platform:users:read',
    'platform:users:manage',
    'platform:bookings:review',
    'platform:observability:read',
  ],
};

export function resolveEffectivePlatformPermissions(
  assignments: ReadonlyArray<{ role: PlatformRole; permissions?: readonly string[] }>,
  isLegacyPlatformReviewer: boolean,
): Set<PlatformPermission> {
  const resolved = new Set<PlatformPermission>();

  if (isLegacyPlatformReviewer) {
    for (const perm of PLATFORM_ROLE_DEFAULT_PERMISSIONS[PlatformRole.PLATFORM_REVIEWER]) {
      resolved.add(perm);
    }
  }

  for (const assignment of assignments) {
    for (const perm of PLATFORM_ROLE_DEFAULT_PERMISSIONS[assignment.role]) {
      resolved.add(perm);
    }
    if (assignment.permissions) {
      for (const custom of assignment.permissions) {
        if ((ALL_PLATFORM_PERMISSIONS as readonly string[]).includes(custom)) {
          resolved.add(custom as PlatformPermission);
        }
      }
    }
  }

  return resolved;
}

export function hasAnyPlatformPermission(
  effective: ReadonlySet<PlatformPermission>,
  required: readonly PlatformPermission[],
): boolean {
  return required.some((perm) => effective.has(perm));
}
