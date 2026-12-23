/**
 * Determines whether an admin navigation link should appear active for the current pathname.
 * Uses exact or subpath boundary matching so sibling prefixes (e.g. /admin/bmc vs /admin/bmc-formatter) do not collide.
 */
export function isAdminNavLinkActive(pathname: string, href: string): boolean {
  if (href === '/admin') return pathname === '/admin';
  return pathname === href || pathname.startsWith(`${href}/`);
}
