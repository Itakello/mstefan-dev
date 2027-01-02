export function copyrightYear(environment: NodeJS.ProcessEnv = process.env) {
  const fixed = environment.SITE_DEPLOYMENT === "private" && environment.VISUAL_REVIEW_TIME;
  return fixed ? new Date(fixed).getUTCFullYear() : new Date().getFullYear();
}
