/**
 * EdgeOne Vite Plugin Adapter - Utility Functions
 */

import fs from "fs/promises";
import path from "path";
import { pathToFileURL } from "url";
import type { Logger, OutputRoute, OutputConfig } from "./types.js";

export {
  ViteConfigParser,
  createViteConfigParser,
  parseViteConfig,
  type ViteConfigInfo,
  type ViteConfigParserOptions,
} from "./vite-config-parser.js";

export function createLogger(verbose: boolean = false): Logger {
  return {
    log: (message: string, ...args: unknown[]) => {
      console.log(`[EdgeOne Adapter] ${message}`, ...args);
    },
    verbose: (message: string, ...args: unknown[]) => {
      if (verbose) console.log(`[EdgeOne Adapter] ${message}`, ...args);
    },
    warn: (message: string, ...args: unknown[]) => {
      console.warn(`[EdgeOne Adapter] ⚠️  ${message}`, ...args);
    },
    error: (message: string, ...args: unknown[]) => {
      console.error(`[EdgeOne Adapter] ❌ ${message}`, ...args);
    },
  };
}

export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function copyDirectory(src: string, dest: string): Promise<void> {
  await fs.cp(src, dest, { recursive: true });
}

export async function ensureDirectory(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

export async function readFile(filePath: string): Promise<string> {
  return fs.readFile(filePath, "utf-8");
}

export async function writeFile(
  filePath: string,
  content: string
): Promise<void> {
  await ensureDirectory(path.dirname(filePath));
  await fs.writeFile(filePath, content);
}

export async function deleteFile(filePath: string): Promise<void> {
  await fs.unlink(filePath);
}

export async function listFiles(
  dir: string,
  logger?: Logger
): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch (error) {
    logger?.verbose(
      `Failed to list files in ${dir}: ${error instanceof Error ? error.message : String(error)}`
    );
    return [];
  }
}

export async function detectConfigFile(
  projectRoot: string,
  patterns: string[]
): Promise<string | null> {
  for (const pattern of patterns) {
    const fullPath = path.join(projectRoot, pattern);
    if (await pathExists(fullPath)) return fullPath;
  }
  return null;
}

export async function detectBuildDir(
  projectRoot: string,
  candidates: string[]
): Promise<string | null> {
  for (const candidate of candidates) {
    const dirPath = path.join(projectRoot, candidate);
    if (await pathExists(dirPath)) return dirPath;
  }
  return null;
}

export async function detectServerEntry(
  serverDir: string,
  candidates: string[] = ["index.js", "index.mjs", "entry.js", "main.js"],
  options?: { recursive?: boolean; logger?: Logger }
): Promise<string | null> {
  const { recursive = true, logger } = options || {};

  for (const candidate of candidates) {
    const entryPath = path.join(serverDir, candidate);
    if (await pathExists(entryPath)) {
      logger?.verbose(`Found server entry: ${entryPath}`);
      return entryPath;
    }
  }

  if (recursive) {
    const subdirs = await listFiles(serverDir, logger);
    for (const subdir of subdirs) {
      const subdirPath = path.join(serverDir, subdir);
      try {
        const stat = await fs.stat(subdirPath);
        if (stat.isDirectory()) {
          for (const candidate of candidates) {
            const entryPath = path.join(subdirPath, candidate);
            if (await pathExists(entryPath)) {
              logger?.verbose(
                `Found server entry in subdirectory: ${entryPath}`
              );
              return entryPath;
            }
          }
        }
      } catch {
        // Ignore stat errors
      }
    }
  }

  return null;
}

export async function loadConfigFile<T = unknown>(
  configPath: string,
  logger?: Logger
): Promise<T | null> {
  try {
    const fileUrl = pathToFileURL(configPath).href;
    const module = await import(`${fileUrl}?t=${Date.now()}`);
    return module.default as T;
  } catch (importError) {
    logger?.verbose(
      `Dynamic import failed for ${configPath}: ${importError instanceof Error ? importError.message : String(importError)}`
    );
    try {
      const content = await fs.readFile(configPath, "utf-8");
      return parseConfigFromContent<T>(content);
    } catch (parseError) {
      logger?.verbose(
        `Config parsing failed for ${configPath}: ${parseError instanceof Error ? parseError.message : String(parseError)}`
      );
      return null;
    }
  }
}

function stripComments(content: string): string {
  let result = content.replace(/\/\*[\s\S]*?\*\//g, "");
  result = result.replace(/\/\/.*$/gm, "");
  return result;
}

function parseConfigFromContent<T>(content: string): T | null {
  try {
    const strippedContent = stripComments(content);
    const config: Record<string, unknown> = {};

    const ssrMatch = strippedContent.match(/ssr\s*:\s*(true|false)/);
    if (ssrMatch) config.ssr = ssrMatch[1] === "true";

    const buildDirMatch = strippedContent.match(
      /buildDirectory\s*:\s*["']([^"']+)["']/
    );
    if (buildDirMatch) config.buildDirectory = buildDirMatch[1];

    const serverBuildFileMatch = strippedContent.match(
      /serverBuildFile\s*:\s*["']([^"']+)["']/
    );
    if (serverBuildFileMatch) config.serverBuildFile = serverBuildFileMatch[1];

    const serverModuleFormatMatch = strippedContent.match(
      /serverModuleFormat\s*:\s*["']([^"']+)["']/
    );
    if (serverModuleFormatMatch)
      config.serverModuleFormat = serverModuleFormatMatch[1];

    return Object.keys(config).length > 0 ? (config as T) : null;
  } catch {
    return null;
  }
}

export function normalizeRoutePath(routePath: string): string {
  let normalized = routePath.replace(/\/+/g, "/");
  if (!normalized.startsWith("/")) normalized = "/" + normalized;
  if (normalized !== "/" && normalized.endsWith("/"))
    normalized = normalized.slice(0, -1);
  return normalized;
}

/** Create a default Build Output API v3 config with two-phase routing */
export function createDefaultOutputConfig(
  routes: OutputRoute[],
  options: { isSSR?: boolean; has404?: boolean } = {}
): OutputConfig {
  const { isSSR = false } = options;
  const outputRoutes: OutputRoute[] = [];

  // Phase 1: pre-processing

  // Long-term cache for hashed static assets (JS/CSS produced by Vite).
  // These files live under /assets/ and contain a content hash in their
  // filenames, so they are safe to cache indefinitely.
  outputRoutes.push({
    src: "^/assets/(.*)$",
    headers: { "cache-control": "public, max-age=31536000, immutable" },
    continue: true,
  });

  // Rewrite extensionless paths to append a trailing slash so they resolve to
  // directory-based static assets (e.g. /demo -> /demo/ -> demo/index.html).
  // This assumes prerendered pages are output in the `{route}/index.html` convention.
  // TODO: Verify framework-specific prerender output format settings (e.g. trailingSlash,
  //       cleanUrls) and conditionally apply or skip this rewrite rule accordingly.
  outputRoutes.push({
    src: "^/([^.]+[^/.])$",
    dest: "/$1/",
    continue: true,
  });

  // -- filesystem separator --
  outputRoutes.push({ handle: "filesystem" });

  // Phase 2: dynamic routes (SSR pages, API routes, etc.)
  outputRoutes.push(...routes);

  // Catch-all fallback for SSR
  if (isSSR) {
    outputRoutes.push({ src: "/.*" });
  }

  return {
    version: 3,
    routes: outputRoutes,
  };
}

export const NODE_REQUEST_CONVERTER_CODE = `
function nodeRequestToWebRequest(nodeReq) {
  // Proxies append to x-forwarded-proto ("http,http"); only the first value is a scheme.
  // EdgeOne's cloud function runtime does NOT set it, so defaulting to 'http' makes
  // React Router see a different origin than the browser's Origin header and reject
  // every same-origin POST (throwIfPotentialCSRFAttack -> 400 Bad Request).
  // Pages deployments always terminate TLS, so 'https' is the correct fallback;
  // an explicit forwarded scheme (dev / proxies) still wins.
  const forwardedProto = nodeReq.headers['x-forwarded-proto'];
  const forwarded = String((Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) || '')
    .split(',')[0].trim().toLowerCase();
  const protocol = forwarded === 'http' || forwarded === 'https' ? forwarded : 'https';
  const host = String(nodeReq.headers['eo-pages-host'] || nodeReq.headers['x-forwarded-host'] || nodeReq.headers.host || 'localhost')
    .split(',')[0].trim();
  const url = \`\${protocol}://\${host}\${nodeReq.url}\`;

  const headers = new Headers();
  for (const [key, value] of Object.entries(nodeReq.headers)) {
    if (value) {
      if (Array.isArray(value)) {
        value.forEach(v => headers.append(key, v));
      } else {
        headers.set(key, value);
      }
    }
  }

  const init = {
    method: nodeReq.method,
    headers: headers,
  };

  if (nodeReq.method !== 'GET' && nodeReq.method !== 'HEAD') {
    // Check if body is already a ReadableStream
    if (nodeReq.body instanceof ReadableStream) {
      init.body = nodeReq.body;
    } else if (typeof nodeReq.on === 'function') {
      // Original Node.js IncomingMessage, can be used as stream
      init.body = nodeReq;
    } else if (nodeReq.body !== undefined && nodeReq.body !== null) {
      // Fallback: use body property if exists
      init.body = nodeReq.body;
    }
    init.duplex = 'half';
  }

  return new Request(url, init);
}
`.trim();

export interface ServerWrapperGeneratorOptions {
  serverEntryPath: string;
  handlerSetup?: string;
  handlerCall: string;
  imports?: string;
  needsNodeRequestConversion?: boolean;
}

export function generateServerWrapperCode(
  options: ServerWrapperGeneratorOptions
): string {
  const {
    serverEntryPath,
    handlerSetup = "",
    handlerCall,
    imports = "",
    needsNodeRequestConversion = true,
  } = options;

  const parts: string[] = [];

  parts.push(`// Server Wrapper for EdgeOne`);
  parts.push(`import * as serverBuild from "${serverEntryPath}";`);
  parts.push(``);

  if (imports) {
    parts.push(imports);
    parts.push(``);
  }

  parts.push(
    `const { default: defaultExport, ...serverExports } = serverBuild;`
  );
  parts.push(``);

  if (handlerSetup) {
    parts.push(handlerSetup);
    parts.push(``);
  }

  if (needsNodeRequestConversion) {
    parts.push(NODE_REQUEST_CONVERTER_CODE);
    parts.push(``);
  }

  parts.push(
    `
async function nodeRequestHandler(nodeReq, ...args) {
  const webRequest = nodeRequestToWebRequest(nodeReq);
  return ${handlerCall};
}

export default nodeRequestHandler;`.trim()
  );

  return parts.join("\n");
}

export function logBuildArtifacts(
  logger: Logger,
  adapterName: string,
  artifacts: {
    clientDir?: string | null;
    serverDir?: string | null;
    serverEntry?: string | null;
  }
): void {
  logger.verbose(`${adapterName} build artifacts:`);
  logger.verbose(`  Client: ${artifacts.clientDir || "not found"}`);
  logger.verbose(`  Server: ${artifacts.serverDir || "not found"}`);
  if (artifacts.serverEntry) {
    logger.verbose(`  Server entry: ${artifacts.serverEntry}`);
  }
}
