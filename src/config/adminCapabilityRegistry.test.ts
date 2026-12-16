import { describe, expect, it } from 'vitest';
import { ADMIN_DOMAIN_CAPABILITY_REGISTRY, ADMIN_NAV_GROUPS, resolveAdminWorkspaceFromPath } from './adminCapabilityRegistry';
import { FEATURE_IDS } from './featureRegistry';

describe('admin capability registry', () => {
  it('governs every registered feature', () => {
    expect(Object.keys(ADMIN_DOMAIN_CAPABILITY_REGISTRY).sort()).toEqual(Object.values(FEATURE_IDS).sort());
  });

  it('resolves canonical and legacy admin paths', () => {
    expect(resolveAdminWorkspaceFromPath('/admin/overview')).toBe('overview');
    expect(resolveAdminWorkspaceFromPath('/admin/dashboard')).toBe('overview');
    expect(resolveAdminWorkspaceFromPath('/admin/users')).toBe('people');
    expect(resolveAdminWorkspaceFromPath('/admin/classes')).toBe('academics');
  });

  it('contains eight canonical workspaces in four groups', () => {
    expect(ADMIN_NAV_GROUPS).toHaveLength(4);
    expect(ADMIN_NAV_GROUPS.flatMap((group) => group.items)).toHaveLength(8);
  });
});
