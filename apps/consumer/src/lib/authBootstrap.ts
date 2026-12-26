import { useEffect, useState } from "react";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { AUTH_BOOTSTRAP_TIMEOUT_MS, isInvalidRefreshToken, withTimeout } from "@rapidual/utils";
import { readCachedAuthSession } from "@/lib/cachedSession";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/store/session";

/** A sign-in that's still good comes back in a few milliseconds. Past this, it's being renewed over the network. */
const SOON_MS = 600;

export function useAuthBootstrap(): { offline: boolean } {
  const { setSession, setInitializing } = useSession();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true;
    let holdingCachedOffline = false;

    const dropInvalidToken = () => {
      holdingCachedOffline = false;
      setSession(null);
      setOffline(false);
      setInitializing(false);
      void supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    };

    const { data: sub } = supabase.auth.onAuthStateChange((event: AuthChangeEvent, session) => {
      if (!active) return;
      setInitializing(false);
      if (session) {
        holdingCachedOffline = false;
        setSession(session);
        setOffline(false);
        return;
      }
      if (event === "SIGNED_OUT") {
        holdingCachedOffline = false;
        setSession(null);
        setOffline(false);
        return;
      }
      // A timed-out refresh later emits INITIAL_SESSION null. That is not a sign-out.
      if (holdingCachedOffline) return;
      setSession(null);
    });

    void (async () => {
      const pending = supabase.auth.getSession();
      void pending
        .then((result) => {
          if (!active) return;
          if (isInvalidRefreshToken(result.error)) {
            dropInvalidToken();
            return;
          }
          const late = result.data.session;
          if (!late) return;
          holdingCachedOffline = false;
          setSession(late);
          setOffline(false);
          setInitializing(false);
        })
        .catch((error: unknown) => {
          if (!active || !isInvalidRefreshToken(error)) return;
          dropInvalidToken();
        });

      const cached = withTimeout(readCachedAuthSession(), AUTH_BOOTSTRAP_TIMEOUT_MS).catch(() => null);
      // Don't hold someone at the launch picture while their sign-in renews. The app opens as them, and every
      // request waits for the new sign-in by itself. If it turns out to be no good, they're signed out as before.
      const early = setTimeout(() => {
        void cached.then((known) => {
          if (!active || !known || !useSession.getState().initializing) return;
          holdingCachedOffline = true;
          setSession(known);
          setInitializing(false);
        });
      }, SOON_MS);
      let session: Session | null = null;
      let invalid = false;
      let failedOffline = false;
      try {
        const result = await withTimeout(pending, AUTH_BOOTSTRAP_TIMEOUT_MS);
        session = result.data.session ?? null;
        if (isInvalidRefreshToken(result.error)) invalid = true;
        // It couldn't reach the server to renew the sign-in. That isn't a sign-out.
        else if (result.error && !session) {
          failedOffline = true;
          session = await cached;
        }
      } catch (error) {
        if (isInvalidRefreshToken(error)) invalid = true;
        else {
          failedOffline = true;
          session = await cached;
        }
      } finally {
        clearTimeout(early);
        if (invalid) dropInvalidToken();
        else if (active) {
          holdingCachedOffline = failedOffline && session != null;
          setSession(session);
          setOffline(failedOffline);
          setInitializing(false);
        }
      }
    })();

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [setSession, setInitializing]);

  return { offline };
}
