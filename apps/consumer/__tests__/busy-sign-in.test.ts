import { signInWithEmail } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

const tries = supabase.auth.signInWithPassword as unknown as jest.Mock;
const said = (status: number) => ({ error: Object.assign(new Error("x"), { status }) });
beforeEach(() => { tries.mockReset(); });

it("asks a busy server once more", async () => {
  tries.mockResolvedValueOnce(said(504)).mockResolvedValueOnce({ error: null });
  await expect(signInWithEmail("a@b.co", "correct horse")).resolves.toBeUndefined();
  expect(tries).toHaveBeenCalledTimes(2);
});

it("never repeats a wrong password", async () => {
  tries.mockResolvedValue(said(400));
  await expect(signInWithEmail("a@b.co", "wrong horse")).rejects.toThrow();
  expect(tries).toHaveBeenCalledTimes(1);
});
