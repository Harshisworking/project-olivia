export function getCallbackUrl(deploymentId: string): string | null {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!appUrl) return null;

  try {
    return new URL(`/api/deployments/${encodeURIComponent(deploymentId)}/callback`, appUrl).toString();
  } catch {
    return null;
  }
}