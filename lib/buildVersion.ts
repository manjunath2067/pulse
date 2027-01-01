// Build identity for cache-busting. On Vercel the git commit SHA (or the
// deployment id for non-git deploys) uniquely identifies the running build.
// The server passes this to the client as a prop; the client polls
// /api/version and reloads once when the deployed version differs from the
// version embedded in the page it is running (stale Chrome iOS tab/BFCache).
export function getBuildVersion(): string {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  if (sha) return sha.slice(0, 12);
  const deployment = process.env.VERCEL_DEPLOYMENT_ID;
  if (deployment) return deployment;
  return 'dev';
}

export const NO_STORE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, max-age=0, must-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
} as const;
