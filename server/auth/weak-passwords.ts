/**
 * Common passwords that pass the 12-character minimum (contract section 3). Compared case-insensitively.
 * Short entries from public lists are already rejected by the length rule, so only long ones are listed.
 */
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  "password1234", "password12345", "password123456", "password123!", "passwordpassword", "password1234!",
  "123456789012", "1234567890123", "12345678901234", "123456123456", "123123123123", "111111111111",
  "000000000000", "121212121212", "112233445566", "987654321098", "qwertyuiopas", "qwerty123456",
  "qwertyqwerty", "qwerty12345678", "1q2w3e4r5t6y", "1qaz2wsx3edc", "zaq12wsxcde3", "1q2w3e4r5t6y7u",
  "asdfghjkl123", "asdfasdfasdf", "zxcvbnm12345", "abc123456789", "abcdefghijkl", "abcd12345678",
  "iloveyou1234", "iloveyouiloveyou", "welcome12345", "welcome123456", "letmein12345", "letmeinletmein",
  "adminadmin12", "administrator", "administrator1", "admin1234567", "changeme1234", "changemechangeme",
  "trustno1trustno1", "monkey123456", "dragon123456", "football1234", "baseball1234", "sunshine1234",
  "princess1234", "superman1234", "starwars1234", "computer1234", "internet1234", "michael12345",
  "shadow123456", "master123456", "whatever1234", "passw0rd1234", "p@ssw0rd1234", "p@ssword1234",
  "timesheet123", "timesheet1234", "worklog12345", "qwertyuiop123", "correcthorsebatterystaple",
]);

/** Repeated single character or a straight run like 123456789012 / abcdefghijkl. */
export function isTrivialPattern(pw: string): boolean {
  if (/^(.)\1+$/.test(pw)) return true;
  const codes = [...pw.toLowerCase()].map((c) => c.codePointAt(0) ?? 0);
  const asc = codes.every((c, i) => i === 0 || c === codes[i - 1] + 1 || (codes[i - 1] === 57 && c === 48));
  const desc = codes.every((c, i) => i === 0 || c === codes[i - 1] - 1 || (codes[i - 1] === 48 && c === 57));
  return asc || desc;
}
