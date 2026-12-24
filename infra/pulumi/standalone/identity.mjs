import { createHash } from "node:crypto";
import { previewNames } from "../../../scripts/preview-environment.mjs";
import { workerIdentityArgs } from "../runtime-resources.mjs";

const upstreamRepositoryId = "1470838962";
const deniedAccountFingerprints = new Set([
  "79a6d65c87db1dae34cdaa4a7009ea541492109c3f056e01d89619786c65694f",
]);

function deniedAccount(accountId) {
  return deniedAccountFingerprints.has(
    createHash("sha256").update(accountId).digest("hex"),
  );
}

export function standaloneIdentity(stack, env) {
  const repositoryId = env.GITHUB_REPOSITORY_ID;
  const repository = env.GITHUB_REPOSITORY;
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  if (
    typeof repositoryId !== "string" ||
    !/^[1-9][0-9]{0,17}$/.test(repositoryId) ||
    repositoryId === upstreamRepositoryId
  )
    throw new Error("A valid fork repository ID is required");
  if (
    typeof repository !== "string" ||
    !/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repository) ||
    repository.split("/")[0].toLowerCase() === "hefesoftsas"
  )
    throw new Error(
      "A fork repository outside the upstream organization is required",
    );
  if (
    typeof accountId !== "string" ||
    !/^[a-f0-9]{32}$/.test(accountId) ||
    deniedAccount(accountId)
  )
    throw new Error("A valid fork Cloudflare account is required");
  const slug = `fork-${repositoryId}`;
  if (stack !== slug)
    throw new Error("Standalone stack must match the fork repository ID");
  const names = previewNames(slug);
  return {
    accountId,
    repositoryId,
    slug,
    names,
    workerArgs: Object.values(names.workers).map((name) =>
      workerIdentityArgs({ accountId, name }),
    ),
  };
}
