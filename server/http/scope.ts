import type { UserRow } from "../users/users";
import { ApiError } from "./errors";

/**
 * Owner scoping for list endpoints (contract section 4): admins may filter by any user (undefined = everyone);
 * employees always get their own rows, and asking for someone else's is 404 like any foreign resource.
 */
export function scopeUserId(actor: UserRow, requested: string | undefined): string | undefined {
  if (actor.role === "admin") return requested;
  if (requested !== undefined && requested !== actor.id) throw new ApiError("not_found");
  return actor.id;
}

/** Owner or admin may read; everyone else gets 404. */
export function canRead(actor: UserRow, ownerId: string): boolean {
  return actor.role === "admin" || actor.id === ownerId;
}
