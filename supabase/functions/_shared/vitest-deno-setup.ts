const env = new Map<string, string>();

(globalThis as unknown as { Deno: unknown }).Deno = {
  env: {
    get: (key: string) => env.get(key),
  },
  serve: () => ({ finished: Promise.resolve() }),
};

(globalThis as unknown as { __laundryEnv: Map<string, string> }).__laundryEnv = env;
