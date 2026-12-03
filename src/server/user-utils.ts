import type { PublicUser } from "~/lib/constants";
import type { users } from "./db/schema";

export function toPublicUser(row: typeof users.$inferSelect): PublicUser {
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    title: row.title,
    role: row.role,
    status: row.status,
    avatarAttachmentId: row.avatarAttachmentId ?? null,
    isEnvMaster: row.isEnvMaster
  };
}
