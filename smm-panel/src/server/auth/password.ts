import bcrypt from "bcryptjs";
import { z } from "zod";

const BCRYPT_COST = 12;

export const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(128, "Password is too long")
  .regex(/[A-Za-z]/, "Password must contain a letter")
  .regex(/[0-9]/, "Password must contain a number");

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** A valid hash of a random string: compared against when the user doesn't exist so
 *  login timing doesn't reveal which emails are registered. */
export const DUMMY_HASH = "$2a$12$csE4to4J.GbxqL1/Pg9zy.OgcmKJLlrWGS7vtnPsonEu24psrjKdS";
