import { Algorithm, hash, verify } from "@node-rs/argon2";
import type { Argon2Params } from "../config";
import { ApiError } from "../http/errors";
import { charLength } from "../http/validate";
import { COMMON_PASSWORDS, isTrivialPattern } from "./weak-passwords";

/** Password policy (contract section 3): 12–128 characters, not common, not equal to the email. 422 weak_password. */
export function assertPasswordPolicy(password: string, email: string): void {
  const len = charLength(password);
  const lower = password.toLowerCase();
  const e = email.trim().toLowerCase();
  if (
    len < 12 ||
    len > 128 ||
    COMMON_PASSWORDS.has(lower) ||
    isTrivialPattern(password) ||
    lower === e ||
    lower === e.split("@")[0]
  ) {
    throw new ApiError("weak_password");
  }
}

/** argon2id hasher; parameters live in the encoded string, so they can be raised later (rehash on login). */
export class PasswordHasher {
  private dummy: Promise<string>;
  constructor(private readonly params: Argon2Params) {
    // Hash for unknown accounts, so "no such user" costs the same as "wrong password" (contract section 3).
    this.dummy = this.hash("dummy-password-for-timing-only");
  }

  hash(password: string): Promise<string> {
    return hash(password, { algorithm: Algorithm.Argon2id, ...this.params });
  }

  async verify(encoded: string | null, password: string): Promise<boolean> {
    try {
      if (encoded === null) {
        await verify(await this.dummy, password);
        return false;
      }
      return await verify(encoded, password);
    } catch {
      return false;
    }
  }

  /** True when the stored hash is not argon2id with the current m/t/p. */
  needsRehash(encoded: string): boolean {
    const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(encoded);
    if (!m) return true;
    return Number(m[1]) !== this.params.memoryCost || Number(m[2]) !== this.params.timeCost || Number(m[3]) !== this.params.parallelism;
  }
}
