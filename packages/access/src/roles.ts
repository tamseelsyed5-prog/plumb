/** Staff access. Independent of plans: paying more never grants a permission, and a role never unlocks a plan. */
export const ROLES = ['user', 'support', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'users:read',
  'users:write',
  'flags:read',
  'flags:write',
  'billing:read',
  'billing:write',
  'system:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const GRANTS: Record<Role, readonly Permission[]> = {
  user: [],
  support: ['users:read', 'flags:read', 'billing:read', 'system:read'],
  admin: PERMISSIONS,
};

export const isRole = (v: unknown): v is Role => ROLES.includes(v as Role);
export const permissionsOf = (role: Role): readonly Permission[] => GRANTS[role];
export const can = (role: Role, permission: Permission): boolean => GRANTS[role].includes(permission);
