import * as pulumi from "@pulumi/pulumi";
import * as cloudflare from "@pulumi/cloudflare";
import { standaloneIdentity } from "./identity.mjs";

const { accountId, repositoryId, slug, names, workerArgs } = standaloneIdentity(
  pulumi.getStack(),
  process.env,
);

// These are new resources only. Existing resources must never be imported.
const protectedResource = { protect: true, retainOnDelete: true };
const auth = new cloudflare.D1Database(
  "auth-database",
  { accountId, name: names.databases.auth },
  { ...protectedResource, ignoreChanges: ["readReplication"] },
);
const domain = new cloudflare.D1Database(
  "domain-database",
  { accountId, name: names.databases.domain },
  { ...protectedResource, ignoreChanges: ["readReplication"] },
);
const documents = new cloudflare.R2Bucket(
  "documents",
  { accountId, name: names.bucket, jurisdiction: "default" },
  protectedResource,
);
const workers = workerArgs.map(
  (args) =>
    new cloudflare.Worker(`runtime-${args.name}`, args, {
      ...protectedResource,
      ignoreChanges: [
        "force",
        "subdomain",
        "logpush",
        "observability",
        "tags",
        "tailConsumers",
        "previewsBaseConfig",
      ],
    }),
);

export const installation = {
  accountId,
  repositoryId,
  slug,
  authD1Id: auth.uuid,
  domainD1Id: domain.uuid,
  workers: workers.map((worker, index) => ({
    name: workerArgs[index].name,
    cloudId: worker.id,
  })),
  documentsBucketName: documents.name,
};
