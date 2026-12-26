function required(key: string, value: string | undefined): string {
  if (!value || value.startsWith("YOUR_")) {
    console.warn(`[env] Missing ${key}. Set it in apps/driver/.env`);
    return value ?? "";
  }
  return value;
}

export const env = {
  supabaseUrl: required("EXPO_PUBLIC_SUPABASE_URL", process.env.EXPO_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: required("EXPO_PUBLIC_SUPABASE_ANON_KEY", process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY),
} as const;

export const supabaseConfigured = (): boolean => Boolean(env.supabaseUrl && env.supabaseAnonKey);
