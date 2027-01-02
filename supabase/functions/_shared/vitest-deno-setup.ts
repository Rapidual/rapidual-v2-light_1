const env = new Map<string, string>();

(globalThis as unknown as { Deno: unknown }).Deno = {
  env: {
    get: (key: string) => env.get(key),
  },
  serve: (handler: (req: Request) => Response | Promise<Response>) => {
    (globalThis as unknown as { __edgeHandler?: typeof handler }).__edgeHandler = handler;
    return { finished: Promise.resolve() };
  },
};

(globalThis as unknown as { __laundryEnv: Map<string, string> }).__laundryEnv = env;
