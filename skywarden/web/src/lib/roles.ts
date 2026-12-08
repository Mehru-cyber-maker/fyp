import { supabaseAdmin } from "./supabase/server";
import { prisma } from "./prisma";

export type Role = "admin" | "operator" | "analyst";

/** Set the role the engine will read from the user's JWT (app_metadata.role) and mirror it in Prisma. */
export async function setRole(userId: string, role: Role) {
  const { error } = await supabaseAdmin().auth.admin.updateUserById(userId, { app_metadata: { role } });
  if (error) throw new Error(error.message);
  await prisma.profile.update({ where: { id: userId }, data: { role } });
}
