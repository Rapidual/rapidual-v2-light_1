/** Signed-in admin. The function checks the JWT itself. */
export async function authorizeAdmin(
  authorization: string | null,
  lookupUser: (authorization: string) => Promise<{ id: string } | null>,
  isAdmin: (userId: string) => Promise<boolean>,
): Promise<boolean> {
  if (!authorization) return false;
  const user = await lookupUser(authorization);
  return user ? isAdmin(user.id) : false;
}
