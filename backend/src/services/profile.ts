import { production } from "../database/clients.js";
import type { Prisma, ProfileSource, User } from "../generated/relive/client.js";

// A customer's profile is part of their row in users. They have one from the moment they gave their name (profile_saved_at).

/** What profileOf needs, to select along with other things of a customer. */
export const profileFields = {
  firstName: true, lastName: true, email: true, dateOfBirth: true, profileSource: true, profileVerified: true, profileSavedAt: true,
} satisfies Prisma.UserSelect;

/** Null: they haven't given their name yet. createdAt: when they first did. */
export const profileOf = (user: Pick<User, keyof typeof profileFields> | null | undefined) =>
  user?.profileSavedAt ? {
    firstName: user.firstName ?? "", lastName: user.lastName ?? "", email: user.email ?? "", dateOfBirth: user.dateOfBirth,
    source: user.profileSource, verified: user.profileVerified, createdAt: user.profileSavedAt,
  } : null;

/** Their answers to "What brings you to Relive today?". Null: never answered. */
export const concernsOf = (user: Pick<User, "concerns"> | null | undefined) => (user?.concerns ?? null) as string[] | null;

export const findProfile = async (userId: string) => profileOf(await production.user.findUnique({ where: { id: userId }, select: profileFields }));

/** NSDL's answer wins over anything typed by hand. */
export const hasVerifiedProfile = async (userId: string) =>
  (await production.user.count({ where: { id: userId, profileSavedAt: { not: null }, profileSource: "NSDL", profileVerified: true } })) > 0;

type Given = { firstName: string; lastName: string; email?: string; dateOfBirth: Date | null; source: ProfileSource; verified: boolean };
/** Saves the profile; without an email, the one they gave earlier stays. */
export async function saveProfile(userId: string, { source, verified, ...given }: Given, client: Pick<Prisma.TransactionClient, "user"> = production) {
  const { profileSavedAt } = await client.user.findUniqueOrThrow({ where: { id: userId }, select: { profileSavedAt: true } });
  const data = { ...given, profileSource: source, profileVerified: verified, profileSavedAt: profileSavedAt ?? new Date() };
  return profileOf(await client.user.update({ where: { id: userId }, data, select: profileFields }))!;
}
