export const requestFixturePermissions = {
  canManageIdentity: false,
  memberships: [{ tenantId: 101, role: "tenant_admin" }],
};

// Keep fixture matchers about the resource path and verify every Request call
// is bound to the fixture's tenant before it reaches those matchers.
export function requestClientFixture<
  T extends Record<string, (path: string, ...args: never[]) => unknown>,
>(methods: T): T {
  return Object.fromEntries(
    Object.entries(methods).map(([name, method]) => [
      name,
      (path: string, ...args: never[]) => {
        const scope = /[?&]tenant=tenant%3A101$/.exec(path);
        if (!scope) throw new Error(`Missing fixture tenant in ${path}`);
        return method(path.slice(0, scope.index), ...args);
      },
    ]),
  ) as T;
}
