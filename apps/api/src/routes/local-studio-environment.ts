import { isLocalPublicOrigin } from "../public-forms/captcha";

export function isLocalStudioEnvironment(env?: {
  SAVIA_API_RESOURCE?: string;
  SAVIA_OAUTH_ISSUER?: string;
}): boolean {
  return (
    isLocalPublicOrigin(env?.SAVIA_API_RESOURCE) &&
    isLocalPublicOrigin(env?.SAVIA_OAUTH_ISSUER)
  );
}
