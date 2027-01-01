import { MAILING_ADDRESS } from "@/lib/company";

/** The address for mail. Until there's a real one, it says so, loudly. Nothing is made up. */
export function MailingAddress() {
  return MAILING_ADDRESS ? <>{MAILING_ADDRESS}</> : <mark className="todo">TODO: mailing address</mark>;
}
