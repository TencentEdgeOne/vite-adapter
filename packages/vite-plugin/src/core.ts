/**
 * EdgeOne Vite Plugin Adapter - Core Plugin Module
 *
 * Handles build artifact detection, static asset copying, server code bundling,
 * route config generation, and config.json generation for EdgeOne deployment.
 */

import type { Plugin, ResolvedConfig } from "vite";
import path from "path";
import type {
  CoreAdapterOptions,
  BuildContext,
  BuildArtifacts,
  OutputConfig,
  RouteInfo,
  ServerBundleConfig,
  FrameworkAdapter,
} from "./types.js";
import {
  createLogger,
  pathExists,
  copyDirectory,
  ensureDirectory,
  writeFile,
  detectServerEntry,
  createDefaultOutputConfig,
} from "./utils.js";
import { ViteConfigParser } from "./vite-config-parser.js";
import {
  bundleServerCode,
  createServerWrapper,
  cleanupWrapper,
} from "./bundler.js";
import {
  addRegexToRoutes,
  convertRoutesToOutputRoutes,
  isDynamicRoute,
} from "./route/index.js";
import fs from "fs/promises";

const SERVER_ENTRY_CANDIDATES = [
  "server.js",
  "server.mjs",
  "index.js",
  "index.mjs",
  "entry.js",
  "entry.mjs",
  "entry-server.js",
  "entry-server.mjs",
];

export function createCoreAdapter(options: CoreAdapterOptions = {}): Plugin {
  const {
    verbose = false,
    adapter,
    hooks = {},
    ssr: ssrOption,
    postBuildAssetSync = false,
  } = options;
  const outputDir = ".edgeone";
  const logger = createLogger(verbose);

  let projectRoot: string;
  let viteConfig: ResolvedConfig;
  let isSSR = false;
  let hasProcessed = false;
  // SSR mode the last processing pass ran with. With the Vite Environment API
  // (sharedPlugins), one plugin instance sees the client environment first and
  // the server environment later, so a client-only pass may need an SSR rerun.
  let processedWithSSR = false;
  let hasServerBundle = false;
  let hasPostBuildAssetSync = false;

  let pendingClientDir: string | null = null;
  let clientBuildPhaseCompleted = false;
  // Output directories of server environments built by this plugin instance
  const serverOutDirs: string[] = [];

  /**
   * Resolve which environment the current hook runs for.
   *
   * Vite 6+ exposes `this.environment`, whose config carries the
   * environment-specific `build` options. With `builder.sharedConfigBuild`
   * (React Router v8, or v7 with `future.v8_viteEnvironmentApi`) the top-level
   * `config.build` is shared by all environments and cannot tell client and
   * server builds apart.
   */
  function resolveBuildPhase(pluginContext: unknown): BuildPhase {
    const environment = (pluginContext as PluginContextWithEnvironment | undefined)
      ?.environment;
    const envConfig = environment?.config;
    const build = envConfig?.build ?? viteConfig.build;
    const outDirRaw = build.outDir || "dist";
    const outDir = path.isAbsolute(outDirRaw)
      ? outDirRaw
      : path.join(projectRoot, outDirRaw);
    const isServer =
      envConfig?.consumer === "server" ||
      typeof build.ssr === "string" ||
      outDir.endsWith("/server") ||
      outDir.endsWith("\\server");

    return { environmentName: environment?.name ?? null, outDir, isServer };
  }

  function createContext(): BuildContext {
    return { projectRoot, outputDir, isSSR, viteConfig, logger };
  }

  // Helper function to check if server build artifacts exist
  async function isServerBuildReady(
    preferredServerDirs: string[] = []
  ): Promise<{
    ready: boolean;
    serverDir?: string;
    serverEntry?: string;
  }> {
    const configParser = viteConfig
      ? new ViteConfigParser(viteConfig, projectRoot, {
          logger,
          serverEntryCandidates: SERVER_ENTRY_CANDIDATES,
        })
      : null;

    // Get base output directory from Vite config (rollup output dir preferred)
    const baseOutDir = configParser ? configParser.getOutputDir() : "dist";

    // Build server directory candidates dynamically based on Vite config.
    // Output dirs of server environments seen in this build come first.
    const serverDirCandidates: string[] = [...preferredServerDirs];

    // If current outDir is already a server directory (e.g., when building SSR)
    if (viteConfig?.build?.ssr && typeof viteConfig.build.ssr === "string") {
      // SSR entry is specified, the outDir itself might be the server output
      serverDirCandidates.push(baseOutDir);
    }

    // Standard SSR build directories (most common patterns)
    serverDirCandidates.push(`${baseOutDir}/server`);

    // Fallback directories for different frameworks
    if (baseOutDir !== "build") {
      serverDirCandidates.push("build/server");
    }
    if (baseOutDir !== "dist") {
      serverDirCandidates.push("dist/server");
    }

    logger.verbose("Server directory candidates:", serverDirCandidates);

    for (const serverDirRel of serverDirCandidates) {
      const serverDir = path.isAbsolute(serverDirRel)
        ? serverDirRel
        : path.join(projectRoot, serverDirRel);
      if (await pathExists(serverDir)) {
        // Check if server entry exists
        for (const entryCandidate of SERVER_ENTRY_CANDIDATES) {
          const entryPath = path.join(serverDir, entryCandidate);
          if (await pathExists(entryPath)) {
            logger.verbose(
              `Server build ready: ${serverDir}, entry: ${entryPath}`
            );
            return { ready: true, serverDir, serverEntry: entryPath };
          }
        }
        // Also check subdirectories for entry files
        try {
          const subdirs = await fs.readdir(serverDir, { withFileTypes: true });
          for (const subdir of subdirs) {
            if (subdir.isDirectory()) {
              for (const entryCandidate of SERVER_ENTRY_CANDIDATES) {
                const entryPath = path.join(
                  serverDir,
                  subdir.name,
                  entryCandidate
                );
                if (await pathExists(entryPath)) {
                  logger.verbose(
                    `Server build ready: ${serverDir}, entry: ${entryPath}`
                  );
                  return { ready: true, serverDir, serverEntry: entryPath };
                }
              }
            }
          }
        } catch {
          // Ignore readdir errors
        }
      }
    }

    return { ready: false };
  }

  async function resolveClientDirForPostBuildSync(
    context: BuildContext
  ): Promise<string | null> {
    if (pendingClientDir && (await pathExists(pendingClientDir))) {
      return pendingClientDir;
    }

    let artifacts: BuildArtifacts;
    if (adapter) {
      const shouldUse = await adapter.detect(context);
      if (!shouldUse) {
        artifacts = await detectBuildArtifacts(context);
      } else {
        artifacts = await adapter.getBuildArtifacts(context);
      }
    } else {
      artifacts = await detectBuildArtifacts(context);
    }

    if (artifacts.clientDir && (await pathExists(artifacts.clientDir))) {
      return artifacts.clientDir;
    }

    return null;
  }

  async function processBuild(): Promise<void> {
    hasProcessed = true;
    processedWithSSR = isSSR;
    hasServerBundle = false;

    try {
      const context = createContext();

      if (hooks.beforeBuild) await hooks.beforeBuild(context);

      let artifacts: BuildArtifacts;
      if (adapter) {
        const shouldUse = await adapter.detect(context);
        if (!shouldUse) {
          logger.warn(
            `Adapter ${adapter.name} detection failed, using default config`
          );
        }
        artifacts = await adapter.getBuildArtifacts(context);
      } else {
        artifacts = await detectBuildArtifacts(context);
      }

      if (pendingClientDir && !artifacts.clientDir) {
        artifacts.clientDir = pendingClientDir;
        artifacts.assetsDir = pendingClientDir;
        logger.verbose(
          "Using pending client dir from deferred phase:",
          pendingClientDir
        );
      }

      if (hooks.afterBuild) await hooks.afterBuild(context, artifacts);
      logger.verbose("artifacts", artifacts);

      await cleanOutputDir(context);
      if (artifacts.clientDir)
        await copyStaticAssets(context, artifacts.clientDir);
      if (isSSR && artifacts.serverEntry) {
        await bundleServer(context, artifacts, adapter);
        await generateConfigJson(context, adapter);
        hasServerBundle = true;
      }

      logger.verbose("EdgeOne adapter processing complete");
    } catch (error) {
      logger.error("EdgeOne adapter processing failed:", error);
      throw error;
    }
  }

  return {
    name: "edgeone-adapter",
    apply: "build",
    enforce: "post",

    configResolved(config) {
      projectRoot = config.root;
      viteConfig = config;

      if (ssrOption !== undefined) {
        logger.verbose("SSR mode configured:", ssrOption);
        isSSR = ssrOption;
      } else {
        logger.verbose(
          "Auto-detecting SSR mode from Vite config",
          config.build.ssr
        );
        isSSR = config.build.ssr !== false && config.build.ssr !== undefined;
      }

      logger.verbose("Project root:", projectRoot);
      logger.verbose("SSR mode:", isSSR);
    },

    async closeBundle() {
      const phase = resolveBuildPhase(this);

      if (phase.isServer) {
        if (!serverOutDirs.includes(phase.outDir)) {
          serverOutDirs.push(phase.outDir);
        }
        // A server environment built by this instance implies SSR, even when
        // the shared top-level config says otherwise (Vite Environment API).
        if (ssrOption === undefined && !isSSR) {
          logger.verbose(
            `Server environment "${phase.environmentName}" detected, enabling SSR mode`
          );
          isSSR = true;
        }
      } else if (await pathExists(phase.outDir)) {
        pendingClientDir = phase.outDir;
      }

      logger.verbose(
        "closeBundle triggered, environment:",
        phase.environmentName ?? "(default)",
        "isSSR:",
        isSSR,
        "outDir:",
        phase.outDir,
        "isServerOutDir:",
        phase.isServer
      );

      // For SSR builds, we need to wait for both client and server to be ready
      if (isSSR) {
        let serverStatus: {
          ready: boolean;
          serverDir?: string;
          serverEntry?: string;
        } | null = null;

        // Record client directory when client build completes
        if (!phase.isServer && !clientBuildPhaseCompleted) {
          logger.verbose(
            "Client build phase detected, deferring asset copy to final phase"
          );
          if (pendingClientDir) {
            logger.verbose("Recorded pending client dir:", pendingClientDir);
          }

          clientBuildPhaseCompleted = true;

          // Check if server is already built (in case of re-build or different build order)
          serverStatus = await isServerBuildReady(serverOutDirs);
          if (!serverStatus.ready) {
            logger.verbose("Server build not ready yet, deferring processing");
            return;
          }
          logger.verbose(
            "Server build already exists, continuing with processing"
          );
        }

        // For SSR mode, always check if server build is ready before processing
        if (!serverStatus) {
          serverStatus = await isServerBuildReady(serverOutDirs);
        }
        if (!serverStatus.ready) {
          logger.verbose("Server build not ready, skipping processing for now");
          // Don't set hasProcessed here, so we can try again on next closeBundle
          return;
        }
      }

      if (hasProcessed && (processedWithSSR || !isSSR)) {
        logger.verbose("Skipping processing (already processed)");
        return;
      }
      if (hasProcessed) {
        logger.verbose(
          "Server build became available after a client-only pass, reprocessing in SSR mode"
        );
      }

      await processBuild();
    },

    buildApp: {
      order: "post",
      async handler() {
        // Environment API builds where no closeBundle could complete the
        // processing (e.g. the server build never showed up): process now.
        if (!hasProcessed) {
          logger.verbose(
            "Build output was not processed during closeBundle, processing after buildApp"
          );
          await processBuild();
          return;
        }

        if (!postBuildAssetSync || hasPostBuildAssetSync) {
          return;
        }

        const context = createContext();

        const clientDir = await resolveClientDirForPostBuildSync(context);
        if (!clientDir) {
          logger.verbose(
            "Post-build asset sync skipped: client directory not found"
          );
          return;
        }

        // Files written by other buildApp hooks (e.g. prerendered HTML) land
        // in the client directory after closeBundle, and files removed there
        // (e.g. `.vite` manifests) must not stay published: mirror it again.
        await fs.rm(path.join(projectRoot, outputDir, "assets"), {
          recursive: true,
          force: true,
        });
        await copyStaticAssets(context, clientDir);
        if (hasServerBundle) {
          await generateConfigJson(context, adapter);
        }
        hasPostBuildAssetSync = true;
        logger.verbose(
          hasServerBundle
            ? "Post-build static assets sync complete and config.json regenerated"
            : "Post-build static assets sync complete"
        );
      },
    },
  };
}

interface BuildPhase {
  environmentName: string | null;
  /** Absolute output directory of the environment being built */
  outDir: string;
  isServer: boolean;
}

interface PluginContextWithEnvironment {
  environment?: {
    name?: string;
    config?: {
      consumer?: "client" | "server";
      build?: { outDir?: string; ssr?: boolean | string };
    };
  };
}

async function detectBuildArtifacts(
  context: BuildContext
): Promise<BuildArtifacts> {
  const { projectRoot, logger, viteConfig, isSSR } = context;

  let clientDir: string | null = null;
  let serverDir: string | null = null;
  let serverEntry: string | null = null;

  const serverEntryCandidates = SERVER_ENTRY_CANDIDATES;

  if (viteConfig) {
    const configParser = new ViteConfigParser(viteConfig, projectRoot, {
      logger,
      serverEntryCandidates,
    });
    const configInfo = await configParser.parse();
    logger.verbose("Vite config parsed:", {
      outDir: configInfo.outDir,
      isSSR: configInfo.isSSR,
      ssrEntry: configInfo.ssrEntry,
    });

    if (configInfo.isSSR) {
      const clientCandidates = [
        path.join(configInfo.absoluteOutDir, "client"),
        configInfo.absoluteOutDir,
      ];
      for (const candidate of clientCandidates) {
        if (await pathExists(candidate)) {
          const hasHtml = await pathExists(path.join(candidate, "index.html"));
          const hasAssets = await pathExists(path.join(candidate, "assets"));
          if (hasHtml || hasAssets) {
            clientDir = candidate;
            logger.verbose(`Found client directory: ${clientDir}`);
            break;
          }
        }
      }
    } else {
      if (await pathExists(configInfo.absoluteOutDir)) {
        clientDir = configInfo.absoluteOutDir;
        logger.verbose(`Found client directory (SPA): ${clientDir}`);
      }
    }

    if (isSSR) {
      serverDir = configInfo.serverDir;
      serverEntry = configInfo.serverEntryPath;
      if (!serverEntry && serverDir) {
        serverEntry = await detectServerEntry(
          serverDir,
          serverEntryCandidates,
          { recursive: true, logger }
        );
      }
    }
  }

  // Fallback detection
  if (!clientDir) {
    const clientPaths = [
      path.join(projectRoot, "dist"),
      path.join(projectRoot, "dist/client"),
      path.join(projectRoot, "build/client"),
      path.join(projectRoot, "build"),
    ];
    for (const p of clientPaths) {
      if (await pathExists(p)) {
        clientDir = p;
        logger.verbose(`Found client build directory (fallback): ${p}`);
        break;
      }
    }
  }

  if (isSSR && !serverDir) {
    const serverPaths = [
      path.join(projectRoot, "dist/server"),
      path.join(projectRoot, "build/server"),
    ];
    for (const p of serverPaths) {
      if (await pathExists(p)) {
        serverDir = p;
        logger.verbose(`Found server build directory (fallback): ${p}`);
        break;
      }
    }
  }

  if (isSSR && serverDir && !serverEntry) {
    serverEntry = await detectServerEntry(serverDir, serverEntryCandidates, {
      recursive: true,
      logger,
    });
  }

  return { clientDir, serverDir, serverEntry, assetsDir: clientDir };
}

async function cleanOutputDir(context: BuildContext): Promise<void> {
  const { projectRoot, outputDir, logger } = context;
  const outputPath = path.join(projectRoot, outputDir);

  const pathsToClean = [
    path.join(outputPath, "assets"),
    path.join(outputPath, "cloud-functions", "ssr-node"),
  ];

  for (const p of pathsToClean) {
    try {
      await fs.rm(p, { recursive: true, force: true });
    } catch {
      // Ignore errors
    }
  }

  await ensureDirectory(outputPath);
  logger.verbose("Output directory cleaned");
}

async function copyStaticAssets(
  context: BuildContext,
  clientDir: string
): Promise<void> {
  const { projectRoot, outputDir, logger } = context;
  const targetPath = path.join(projectRoot, outputDir, "assets");
  await copyDirectory(clientDir, targetPath);
  logger.verbose(`Static assets copied to ${outputDir}/assets`);
}

async function bundleServer(
  context: BuildContext,
  artifacts: BuildArtifacts,
  adapter?: FrameworkAdapter
): Promise<void> {
  const { projectRoot, outputDir, logger } = context;

  if (!artifacts.serverEntry) {
    logger.warn("Server entry file not found, skipping server bundling");
    return;
  }

  const outputPath = path.join(projectRoot, outputDir, "cloud-functions", "ssr-node");
  const outputFile = path.join(outputPath, "handler.js");
  const adapterHooks = adapter?.hooks || {};
  const wrapperConfig = { serverEntryPath: artifacts.serverEntry };
  const serverDir = artifacts.serverDir || path.dirname(artifacts.serverEntry);

  let wrapperPath: string;
  if (adapterHooks.generateServerWrapper) {
    const wrapperContent = await adapterHooks.generateServerWrapper(
      context,
      wrapperConfig
    );
    wrapperPath = path.join(serverDir, "server-wrapper.temp.js");
    await writeFile(wrapperPath, wrapperContent);
  } else {
    wrapperPath = await createServerWrapper(context, wrapperConfig);
  }

  let bundleConfig: ServerBundleConfig = {
    entryPoints: [wrapperPath],
    outfile: outputFile,
    esbuildOptions: { absWorkingDir: serverDir },
  };

  if (context.viteConfig && adapterHooks.beforeBundle) {
    bundleConfig = await adapterHooks.beforeBundle(context, bundleConfig);
  }

  const bundleResult = await bundleServerCode(context, bundleConfig);
  await cleanupWrapper(wrapperPath);

  // Extract bundled files from metafile to avoid copying already-inlined files
  const bundledFiles = getBundledFiles(bundleResult.metafile, serverDir);

  // Copy only server-side files that were NOT inlined into handler.js
  await copyServerAssets(
    serverDir,
    outputPath,
    artifacts.serverEntry,
    bundledFiles,
    logger
  );

  if (adapterHooks.afterBundle) {
    await adapterHooks.afterBundle(context, outputFile);
  }

  logger.verbose(
    `Server code bundled to ${outputDir}/cloud-functions/ssr-node/handler.js`
  );
}

/**
 * Extract the set of files that were bundled/inlined into handler.js from esbuild metafile.
 * Returns a Set of absolute file paths that are already included in the bundle.
 */
function getBundledFiles(
  metafile: import("esbuild").Metafile | undefined,
  serverDir: string
): Set<string> {
  const bundledFiles = new Set<string>();

  if (!metafile?.inputs) {
    return bundledFiles;
  }

  for (const inputPath of Object.keys(metafile.inputs)) {
    // esbuild metafile uses relative paths from absWorkingDir
    // Convert to absolute path for comparison
    const absolutePath = path.isAbsolute(inputPath)
      ? inputPath
      : path.resolve(serverDir, inputPath);
    bundledFiles.add(absolutePath);
  }

  return bundledFiles;
}

/**
 * Copy server build files to cloud-functions/ssr-node directory.
 * Only copies files that are NOT already bundled into handler.js.
 * This ensures files needed at runtime (non-JS assets, dynamic imports, etc.) are available.
 */
async function copyServerAssets(
  serverDir: string,
  outputPath: string,
  serverEntry: string,
  bundledFiles: Set<string>,
  logger: { verbose: (msg: string, ...args: unknown[]) => void }
): Promise<void> {
  const serverEntryFileName = path.basename(serverEntry);
  let copiedCount = 0;
  let skippedCount = 0;

  async function copyRecursive(
    srcDir: string,
    destDir: string,
    relativePath: string = ""
  ): Promise<void> {
    const entries = await fs.readdir(srcDir, { withFileTypes: true });

    for (const entry of entries) {
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      const currentRelativePath = relativePath
        ? `${relativePath}/${entry.name}`
        : entry.name;

      // Skip the main server entry file (already bundled into handler.js)
      if (relativePath === "" && entry.name === serverEntryFileName) continue;

      // Skip temporary files generated during build
      if (entry.name.endsWith(".temp.js") || entry.name.endsWith(".temp.mjs"))
        continue;

      if (entry.isDirectory()) {
        // Recursively process directories
        await copyRecursive(srcPath, destPath, currentRelativePath);
      } else if (entry.isFile()) {
        // Check if this file was already bundled into handler.js
        const absoluteSrcPath = path.resolve(srcPath);
        if (bundledFiles.has(absoluteSrcPath)) {
          skippedCount++;
          logger.verbose(`Skipped (already bundled): ${currentRelativePath}`);
          continue;
        }

        // Copy the file
        try {
          await ensureDirectory(destDir);
          await fs.copyFile(srcPath, destPath);
          copiedCount++;
          logger.verbose(`Copied server file: ${currentRelativePath}`);
        } catch (error) {
          logger.verbose(
            `Failed to copy ${currentRelativePath}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    }
  }

  await copyRecursive(serverDir, outputPath);

  if (copiedCount > 0 || skippedCount > 0) {
    logger.verbose(
      `Server assets: copied ${copiedCount}, skipped ${skippedCount} (already bundled)`
    );
  }
}

function getStaticHtmlCandidates(assetsDir: string, routePath: string): string[] {
  if (routePath === "/") {
    return [path.join(assetsDir, "index.html")];
  }

  const normalizedPath = routePath.replace(/^\/+/, "").replace(/\/+$/, "");
  return [
    path.join(assetsDir, normalizedPath, "index.html"),
    path.join(assetsDir, `${normalizedPath}.html`),
  ];
}

async function hasStaticHtmlForRoute(
  assetsDir: string,
  routePath: string,
  cache: Map<string, boolean>
): Promise<boolean> {
  const key = routePath || "/";
  if (cache.has(key)) {
    return cache.get(key) === true;
  }

  const candidates = getStaticHtmlCandidates(assetsDir, key);
  for (const filePath of candidates) {
    if (await pathExists(filePath)) {
      cache.set(key, true);
      return true;
    }
  }

  cache.set(key, false);
  return false;
}

async function filterRoutesByStaticHtml(
  context: BuildContext,
  routes: RouteInfo[]
): Promise<RouteInfo[]> {
  const { projectRoot, outputDir, logger } = context;
  const assetsDir = path.join(projectRoot, outputDir, "assets");

  if (!(await pathExists(assetsDir))) {
    return routes;
  }

  const staticHtmlCache = new Map<string, boolean>();
  const filteredRoutes: RouteInfo[] = [];
  let skippedStaticCount = 0;

  for (const route of routes) {
    const routePath = route.srcRoute || route.path;

    if (isDynamicRoute(routePath)) {
      filteredRoutes.push(route);
      continue;
    }

    if (await hasStaticHtmlForRoute(assetsDir, routePath, staticHtmlCache)) {
      skippedStaticCount++;
      logger.verbose(
        `Skipped route from config.json (static HTML exists): ${routePath}`
      );
      continue;
    }

    filteredRoutes.push(route);
  }

  if (skippedStaticCount > 0) {
    logger.verbose(
      `Filtered ${skippedStaticCount} static SSG routes from config.json`
    );
  }

  return filteredRoutes;
}

async function generateConfigJson(
  context: BuildContext,
  adapter?: FrameworkAdapter
): Promise<void> {
  const { projectRoot, outputDir, isSSR, logger } = context;

  let routes: RouteInfo[] = [];
  const adapterHooks = adapter?.hooks || {};

  if (adapterHooks.generateRoutes) {
    routes = await adapterHooks.generateRoutes(context);
  } else {
    routes = [{ path: "/", isStatic: !isSSR, srcRoute: "/" }];
  }

  const filteredRoutes = await filterRoutesByStaticHtml(context, routes);
  const outputRoutes = convertRoutesToOutputRoutes(filteredRoutes);

  const configHook = adapterHooks.generateConfig;

  let outputConfig: OutputConfig;
  if (configHook) {
    const routesWithRegex = addRegexToRoutes(filteredRoutes);
    outputConfig = await configHook(context, routesWithRegex);
  } else {
    outputConfig = createDefaultOutputConfig(outputRoutes, { isSSR });
  }

  const configContent = JSON.stringify(outputConfig, null, 2);
  await writeFile(
    path.join(projectRoot, outputDir, "cloud-functions", "ssr-node", "config.json"),
    configContent
  );

  logger.verbose(
    `config.json generated with ${filteredRoutes.length}/${routes.length} routes`
  );
}

export default createCoreAdapter;
