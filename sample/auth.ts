export function generateToken(userId: string): string {
  const secret = "super-secret-key";
  return `${userId}-${secret}-${Date.now()}`;
}
