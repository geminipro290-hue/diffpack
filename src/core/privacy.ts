/** Default path policy. This does not inspect or redact the contents of eligible files. */
const protectedNames = new Set([
  // Credential stores. Protect their children even if the requested root is inside one.
  ".aws",
  ".azure",
  ".docker",
  ".gcloud",
  "gcloud",
  ".git",
  ".gnupg",
  ".kube",
  ".ssh",
  ".secrets",
  "secrets",
  // Login and package-manager files.
  ".netrc",
  "_netrc",
  ".npmrc",
  ".dockercfg",
  ".pypirc",
  ".git-credentials",
  ".gitcookies",
  ".htpasswd",
  ".vault-token",
  ".pgpass",
  "pgpass.conf",
  ".my.cnf",
  ".yarnrc.yml",
  "auth.json",
  ".pg_service.conf",
  "credentials",
  ".credentials",
  "credentials.db",
  "credentials.yml.enc",
  "access_tokens.db",
  "kubeconfig",
  // Common exported provider files.
  "accesstokens.json",
  "azureprofile.json",
  "google-services.json",
  "googleservice-info.plist",
]);

// Keep suffixes anchored. For example, key.ts and credentials.ts are ordinary source files.
const keyMaterial = /\.(?:key|pem|ppk|p8|p12|pfx|pkcs12|jks|keystore|kdbx|der|cer|crt|cert)$/;
const sshIdentity = /^id_(?:rsa|dsa|ecdsa|ed25519|ed448|xmss)(?:[._-]|$)/;
const configFile = /\.(?:json|ya?ml|ini|toml|properties|conf|cfg|xml|txt|csv)$/;
const credentialLabel =
  /(?:^|[._-])(?:credentials?|secrets?|client[._-]?secrets?|service[._-]?account(?:[._-]?key)?|firebase[._-]?adminsdk|private[._-]?key)(?:[._-]|$)/;
const databaseConfig =
  /^(?:db|database)(?:[._-](?:config|dev|development|local|prod|production|staging|test))*\.(?:json|ya?ml|ini|toml|properties|conf|cfg|xml|php)$/;
const backupSuffix = /(?:~|\.(?:bak|backup|old|orig|save|swp|tmp))$/;

function protectedPart(part: string): boolean {
  // Also recognize copies such as id_ed25519.old and server.pem.bak.
  let name = part;
  while (backupSuffix.test(name)) name = name.replace(backupSuffix, "");
  if (protectedNames.has(name)) return true;
  // Keep templates private too. A sample file can still carry real values.
  if (
    /^\.env(?:rc)?(?:[._-]|$)/.test(name) ||
    /\.env(?:$|\.(?:local|development|production|test|staging)$)/.test(name)
  )
    return true;
  if (sshIdentity.test(name) && !name.endsWith(".pub")) return true;
  if (keyMaterial.test(name) || databaseConfig.test(name)) return true;
  if (/^(?:db|database)[._-]config\.[cm]?[jt]s$/.test(name)) return true;
  if (/^(?:aws|gcp|google|azure)[._-]?(?:service[._-]?)?key\.json$/.test(name)) return true;
  if (/\.(?:tfstate|tfvars)(?:\.json)?$/.test(name)) return true;
  return configFile.test(name) && credentialLabel.test(name);
}

/** Apply before ignore negations, ranking, truncation and Git hunk extraction. */
export function isSensitivePath(path: string): boolean {
  // Treat slash and backslash as separators regardless of the host OS.
  return path
    .toLowerCase()
    .split(/[\\/]+/)
    .some((part) => protectedPart(part.replace(/[. ]+$/, "")));
}
