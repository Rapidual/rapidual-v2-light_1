import { signedByJob } from "../_shared/signedJob.ts";

export { SIGNATURE_MAX_AGE_SECONDS, signBody, signedByJob } from "../_shared/signedJob.ts";

/** The nightly job, or a signed-in admin. */
export async function authorize(
  request: { authorization: string | null; signature: string | null; body: string },
  deps: {
    secret: string | null;
    now: Date;
    lookupUser: (authorization: string) => Promise<{ id: string } | null>;
    isAdmin: (userId: string) => Promise<boolean>;
  },
): Promise<boolean> {
  if (await signedByJob(request.body, request.signature, deps.secret, deps.now)) return true;
  if (!request.authorization) return false;
  const user = await deps.lookupUser(request.authorization);
  return user ? deps.isAdmin(user.id) : false;
}
