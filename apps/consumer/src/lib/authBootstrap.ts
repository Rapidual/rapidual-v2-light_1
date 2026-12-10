import { useEffect, useState } from "react";
import * as SplashScreen from "expo-splash-screen";
import type { Session } from "@supabase/supabase-js";
import { AUTH_BOOTSTRAP_TIMEOUT_MS, isInvalidRefreshToken, withTimeout } from "@rapidual/utils";
import { readCachedAuthSession } from "@/lib/cachedSession";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/store/session";

export function useAuthBootstrap(): { offline: boolean } {
  const { setSession, setInitializing } = useSession();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true;
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setSession(session);
      setInitializing(false);
      if (session) setOffline(false);
    });

    void (async () => {
      const pending = supabase.auth.getSession();
      void pending
        .then((result) => {
          if (!active) return;
          const late = result.data.session;
          if (!late) return;
          setSession(late);
          setOffline(false);
          setInitializing(false);
        })
        .catch(() => undefined);

      const cached = withTimeout(readCachedAuthSession(), AUTH_BOOTSTRAP_TIMEOUT_MS).catch(() => null);
      let session: Session | null = null;
      let invalid = false;
      let failedOffline = false;
      try {
        const result = await withTimeout(pending, AUTH_BOOTSTRAP_TIMEOUT_MS);
        if (isInvalidRefreshToken(result.error)) invalid = true;
        else session = result.data.session ?? null;
      } catch (error) {
        if (isInvalidRefreshToken(error)) invalid = true;
        else {
          failedOffline = true;
          session = await cached;
        }
      } finally {
        if (invalid) void supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        if (active) {
          setSession(invalid ? null : session);
          setOffline(invalid ? false : failedOffline);
          setInitializing(false);
          void SplashScreen.hideAsync().catch(() => undefined);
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
