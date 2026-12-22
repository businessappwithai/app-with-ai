/**
 * Better Auth database adapter using Kysely
 */

import type { Insertable, Kysely, Selectable, Updateable } from "kysely";
import type {
  AuthAccountsTable,
  AuthSessionsTable,
  AuthUsersTable,
  AuthVerificationTokensTable,
  Database,
} from "../config/db.types.js";

type AuthUser = Selectable<AuthUsersTable>;
type AuthSession = Selectable<AuthSessionsTable>;
type AuthAccount = Selectable<AuthAccountsTable>;
type AuthVerificationToken = Selectable<AuthVerificationTokensTable>;

/** What a sign-up hands the adapter: the identity, never the timestamps or the flags. */
export interface NewAuthUser {
  id: string;
  email: string;
  name?: string | null;
  image?: string | null;
}

export interface NewAuthSession {
  id: string;
  userId: string;
  token: string;
  /** A Date from the auth library, or the ISO text the column stores. */
  expiresAt: Date | string;
}

/** The timestamp columns are `varchar(64)`: they hold ISO 8601 text. */
function timestamp(value: Date | string = new Date()): string {
  return typeof value === "string" ? value : value.toISOString();
}

/**
 * Create a Kysely adapter for Better Auth
 */
export function createKyselyAdapter(db: Kysely<Database>) {
  return {
    // User operations
    createUser: async (user: NewAuthUser): Promise<AuthUser | undefined> => {
      const now = timestamp();
      return await db
        .insertInto("auth_users")
        .values({
          id: user.id,
          email: user.email,
          name: user.name ?? null,
          image: user.image ?? null,
          emailVerified: false,
          createdAt: now,
          updatedAt: now,
        })
        .returningAll()
        .executeTakeFirst();
    },

    getUser: async (id: string): Promise<AuthUser | undefined> => {
      return await db.selectFrom("auth_users").selectAll().where("id", "=", id).executeTakeFirst();
    },

    getUserByEmail: async (email: string): Promise<AuthUser | undefined> => {
      return await db
        .selectFrom("auth_users")
        .selectAll()
        .where("email", "=", email)
        .executeTakeFirst();
    },

    updateUser: async (
      id: string,
      data: Omit<Updateable<AuthUsersTable>, "id" | "createdAt" | "updatedAt">
    ): Promise<AuthUser | undefined> => {
      return await db
        .updateTable("auth_users")
        .set({ ...data, updatedAt: timestamp() })
        .where("id", "=", id)
        .returningAll()
        .executeTakeFirst();
    },

    deleteUser: async (id: string): Promise<void> => {
      await db.deleteFrom("auth_users").where("id", "=", id).execute();
    },

    // Session operations
    createSession: async (session: NewAuthSession): Promise<AuthSession | undefined> => {
      const now = timestamp();
      return await db
        .insertInto("auth_sessions")
        .values({
          id: session.id,
          userId: session.userId,
          token: session.token,
          expiresAt: timestamp(session.expiresAt),
          createdAt: now,
          updatedAt: now,
        })
        .returningAll()
        .executeTakeFirst();
    },

    getSession: async (token: string): Promise<AuthSession | undefined> => {
      return await db
        .selectFrom("auth_sessions")
        .selectAll()
        .where("token", "=", token)
        .executeTakeFirst();
    },

    updateSession: async (
      token: string,
      data: { expiresAt?: Date | string }
    ): Promise<AuthSession | undefined> => {
      return await db
        .updateTable("auth_sessions")
        .set({
          ...(data.expiresAt === undefined ? {} : { expiresAt: timestamp(data.expiresAt) }),
          updatedAt: timestamp(),
        })
        .where("token", "=", token)
        .returningAll()
        .executeTakeFirst();
    },

    deleteSession: async (token: string): Promise<void> => {
      await db.deleteFrom("auth_sessions").where("token", "=", token).execute();
    },

    // Account operations (for OAuth)
    createAccount: async (
      account: Insertable<AuthAccountsTable>
    ): Promise<AuthAccount | undefined> => {
      return await db.insertInto("auth_accounts").values(account).returningAll().executeTakeFirst();
    },

    getAccount: async (userId: string, provider: string): Promise<AuthAccount | undefined> => {
      return await db
        .selectFrom("auth_accounts")
        .selectAll()
        .where("userId", "=", userId)
        .where("provider", "=", provider)
        .executeTakeFirst();
    },

    deleteAccount: async (userId: string, provider: string): Promise<void> => {
      await db
        .deleteFrom("auth_accounts")
        .where("userId", "=", userId)
        .where("provider", "=", provider)
        .execute();
    },

    // Verification token operations
    createVerificationToken: async (
      token: Insertable<AuthVerificationTokensTable>
    ): Promise<AuthVerificationToken | undefined> => {
      return await db
        .insertInto("auth_verification_tokens")
        .values(token)
        .returningAll()
        .executeTakeFirst();
    },

    getVerificationToken: async (token: string): Promise<AuthVerificationToken | undefined> => {
      return await db
        .selectFrom("auth_verification_tokens")
        .selectAll()
        .where("token", "=", token)
        .executeTakeFirst();
    },

    deleteVerificationToken: async (token: string): Promise<void> => {
      await db.deleteFrom("auth_verification_tokens").where("token", "=", token).execute();
    },
  };
}
