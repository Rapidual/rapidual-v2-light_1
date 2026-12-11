import { useEffect, useState } from "react";
import * as SplashScreen from "expo-splash-screen";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { AUTH_BOOTSTRAP_TIMEOUT_MS, isInvalidRefreshToken, withTimeout } from "@rapidual/utils";
import { supabaseConfigured } from "@/data/ops";
import { readCachedAuthSession } from "@/lib/cachedSession";
import { supabase } from "@/lib/supabase";
import { useOps } from "@/store/manifest";
import { useSession } from "@/store/session";

async function hydrateOps(): Promise<void> {
  try {
    await useOps.getState().hydrate();
  } catch {
    return;
  }
}

export function useAuthBootstrap(): { offline: boolean } {
  const { setSession, setInitializing, setDemo } = useSession();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true;
    let holdingCachedOffline = false;

    if (!supabaseConfigured()) {
      setDemo(true);
      setSession(null);
      setInitializing(false);
      void SplashScreen.hideAsync().catch(() => undefined);
      return;
    }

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
        void hydrateOps();
        return;
      }
      if (event === "SIGNED_OUT") {
        holdingCachedOffline = false;
        setSession(null);
        setOffline(false);
        void hydrateOps();
        return;
      }
      // A timed-out refresh later emits INITIAL_SESSION null. That is not a sign-out.
      if (holdingCachedOffline) return;
      setSession(null);
      void hydrateOps();
    });

    void boot();

    async function boot(): Promise<void> {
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
        if (invalid) dropInvalidToken();
        else if (active) {
          holdingCachedOffline = failedOffline && session != null;
          setSession(session);
          setOffline(failedOffline);
          setInitializing(false);
        }
        if (active) void SplashScreen.hideAsync().catch(() => undefined);
      }
      if (active) await hydrateOps();
    }

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [setSession, setInitializing, setDemo]);

  return { offline };
}
