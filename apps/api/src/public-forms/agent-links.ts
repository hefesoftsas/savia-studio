import { publicLinkUrl } from "../public-links/lifecycle";

export const quoterDirectoryPath = "/api/public/quoters";
export const quoterCatalogPath = quoterDirectoryPath + "/catalog.json";

export function quoteAgentLinks(origin: string, token: string) {
  const agentUrl = publicLinkUrl(
    origin,
    "/api/public/forms/" + token + "/agent",
  );
  return { agentUrl, agentMcpUrl: agentUrl + "/mcp" };
}

export function quoteHandoffUrl(origin: string, token: string) {
  return publicLinkUrl(origin, "/public/forms/" + token + "?agent=1");
}
