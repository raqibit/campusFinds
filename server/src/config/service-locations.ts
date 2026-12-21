import { mongo } from "mongoose";

// Let the driver parse both SRV and standard multi-host Atlas connection strings.
// Constructing the client parses options locally without opening a connection.
export function isAtlasDatabase(uri: string, development = false) {
  try {
    const options = new mongo.MongoClient(uri).options;
    const hosts = options.srvHost ? [options.srvHost] : options.hosts.map(address => address.host);
    return hosts.length > 0 && hosts.every(host => host?.toLowerCase().endsWith(".mongodb.net")) &&
      options.tls === true && !options.tlsInsecure && !options.tlsAllowInvalidCertificates &&
      !options.tlsAllowInvalidHostnames && (!development || /(?:^|[-_])dev(?:elopment)?$/i.test(options.dbName));
  } catch {
    return false;
  }
}

export function isSupabaseStorage(value: string) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.port && !url.username && !url.password &&
    !url.search && !url.hash && url.hostname.endsWith(".supabase.co") &&
    url.pathname.replace(/\/$/, "") === "/storage/v1/s3";
}
