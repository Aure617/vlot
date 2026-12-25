import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "./config.ts";

const file = path.join(config.dataDir, "secret");
if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
const secret = readFileSync(file, "utf8").trim();

const digest = (value: string) => createHmac("sha256", secret).update(value).digest();
const safeEqual = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export const COOKIE = "vlot";
export const needsPassword = () => config.password !== "";
/** Changing the password signs everyone out, because the token is derived from it. */
export const token = () => digest(`session:${config.password}`).toString("hex");

export function checkToken(value: string | undefined): boolean {
  if (!needsPassword()) return true;
  return Boolean(value) && safeEqual(Buffer.from(value!), Buffer.from(token()));
}

let failures: number[] = [];
export function tryLogin(password: string): "ok" | "wrong" | "wait" {
  failures = failures.filter((t) => t > Date.now() - 10 * 60_000);
  if (failures.length >= 10) return "wait";
  if (safeEqual(digest(password), digest(config.password))) {
    failures = [];
    return "ok";
  }
  failures.push(Date.now());
  return "wrong";
}

/**
 * Without a password the app only answers on this computer. Checking the Host header stops
 * another website from reaching it through the browser.
 */
export function sameSite(host: string | undefined, origin: string | undefined): boolean {
  if (!host) return false;
  if (!needsPassword() && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return false;
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
