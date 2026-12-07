/** Pages du tableau de bord : ni mesure d'audience, ni pixel publicitaire.
    `/admin` et ce qui est dessous, pas un futur `/administration`. */
export function isAdminPath(pathname: string | null | undefined): boolean {
  return pathname === "/admin" || Boolean(pathname?.startsWith("/admin/"));
}
