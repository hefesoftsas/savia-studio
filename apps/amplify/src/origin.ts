export function validateAmplifyOrigin(
  config: { canonicalHost: string; publicOrigin: string },
  branchArn: string | undefined,
) {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(
    config.canonicalHost,
  );
  if (!local && (!branchArn || !config.publicOrigin.startsWith("https://")))
    throw new Error(
      "Amplify requires a trusted HTTPS origin and a backend branch.",
    );
  if (branchArn && local)
    throw new Error("A deployed backend must use a public HTTPS origin.");
}
