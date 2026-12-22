/**
 * Which role *names* make their holder an administrator of this platform: "Admin" and
 * "Administrator", in any case, and no other. A name that only contains the word is an ordinary
 * role — a model's "Security Admin" or "Integration Admin", and the "Administrator (model role)"
 * the generator writes for a model role called `admin`. Reading those as administrators gave them
 * every log line, every owner's rows and every data source, whatever their permissions said.
 */
export function isAdminRoleName(name: string | null | undefined): boolean {
  const key = (name ?? "").trim().toLowerCase();
  return key === "admin" || key === "administrator";
}

/** Whether a role makes its holder an administrator, by its name or by a wildcard permission. */
export function isPrivilegedRole(name: string, permissions: readonly string[]): boolean {
  return isAdminRoleName(name) || permissions.includes("*:*") || permissions.includes("admin:*");
}
