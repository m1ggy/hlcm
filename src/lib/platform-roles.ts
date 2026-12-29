// Roles the platform console can give a workspace's people (src/lib/platform.ts).
// Caregivers and clients sign in differently, so they're changed inside the
// workspace. No server imports: the console's client components read this too.
export const CONSOLE_ROLES = ["OWNER", "ADMIN", "ACCOUNTANT", "MANAGER", "STAFF"] as const;
export type ConsoleRole = (typeof CONSOLE_ROLES)[number];
