// What a limited admin ("manager") may do in the admin portal.
//
// Full admins have role 'admin' and can do everything. A manager has role
// 'manager' and a list of permissions on their users/<uid> profile. The same
// list is enforced in three places — keep them in step:
//   - firestore.rules → can('<permission>')
//   - api/_lib/adminAuth.ts → ADMIN_PERMISSIONS / verifyPermission()
//   - here, for the portal's menu and pages
// The Dashboard (revenue), Payments, Organisers and Users stay full-admin only.

export const ADMIN_PERMISSIONS = ['events', 'artists', 'media', 'tickets', 'door-staff'] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<AdminPermission, { label: string; note: string }> = {
  events: { label: 'Events', note: 'Add, edit, publish and remove events' },
  artists: { label: 'Artists', note: 'Add, edit and remove artist profiles' },
  media: { label: 'Media library', note: 'Upload and remove images' },
  tickets: { label: 'Tickets & orders', note: 'Tickets, orders, check-in, issuing tickets and clients' },
  'door-staff': { label: 'Door staff', note: 'Create and manage gate logins' },
};

/** Ready-made access levels for the "Add user" form. */
export const ACCESS_PRESETS: { id: string; label: string; note: string; role: 'admin' | 'manager' | 'user'; permissions: AdminPermission[] }[] = [
  { id: 'full', label: 'Full admin', note: 'Everything, including revenue, payments, organisers and users', role: 'admin', permissions: [] },
  { id: 'catalogue', label: 'Events & artists manager', note: 'Events, artists and the media library only', role: 'manager', permissions: ['events', 'artists', 'media'] },
  { id: 'events', label: 'Events manager', note: 'Events and the media library only', role: 'manager', permissions: ['events', 'media'] },
  { id: 'ticketing', label: 'Ticketing & check-in', note: 'Tickets, orders, check-in and door staff', role: 'manager', permissions: ['tickets', 'door-staff'] },
  { id: 'custom', label: 'Custom', note: 'Pick exactly which areas they can manage', role: 'manager', permissions: [] },
  { id: 'customer', label: 'Customer (no admin access)', note: 'A normal site account', role: 'user', permissions: [] },
];

/** Keep only known permissions, in the standard order. */
export function cleanPermissions(list: unknown): AdminPermission[] {
  const set = new Set(Array.isArray(list) ? list : []);
  return ADMIN_PERMISSIONS.filter((p) => set.has(p));
}

/** Short summary, e.g. "Events, Artists, Media library". */
export function describeAccess(role: string, permissions?: unknown): string {
  if (role === 'admin') return 'Full admin';
  if (role !== 'manager') return '';
  const list = cleanPermissions(permissions);
  return list.length ? list.map((p) => PERMISSION_LABELS[p].label).join(', ') : 'No areas yet';
}

/** Admin portal sections each permission opens. */
export const SECTION_PERMISSION: Record<string, AdminPermission | 'full' | 'any'> = {
  dashboard: 'full',
  tickets: 'tickets',
  orders: 'tickets',
  reports: 'tickets',
  marketing: 'events',
  reviews: 'events',
  clients: 'tickets',
  payments: 'full',
  events: 'events',
  artists: 'artists',
  organizers: 'full',
  media: 'media',
  users: 'full',
  'door-staff': 'door-staff',
  activity: 'full',
  requests: 'full',
  settings: 'any',
};
