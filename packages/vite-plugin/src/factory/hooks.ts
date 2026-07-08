/**
 * Hook Creation Functions - Internal functions for creating adapter hooks
 */

import path from "path";
import type {
  BuildContext,
  BuildArtifacts,
  RouteInfo,
  OutputConfig,
  ServerWrapperConfig,
  ServerBundleConfig,
  EsbuildConfig,
  ServerWrapperPreset,
} from "../types.js";
import {
  pathExists,
  detectConfigFile,
  detectBuildDir,
  detectServerEntry,
  generateServerWrapperCode,
  createDefaultOutputConfig,
  logBuildArtifacts,
} from "../utils.js";
import { ViteConfigParser } from "../vite-config-parser.js";
import { parseRoutesFromSources, convertRoutesToOutputRoutes, type RouteSource } from "../route/index.js";
import { resolvePreset } from "./presets.js";

// Re-export types for convenience
export type { EsbuildConfig, ServerWrapperPreset };

export interface BuildDirConfig {
  client: string[];
  server?: string[];
}

export interface RouteSourceConfig {
  sources?: RouteSource[];
  defaultRoutes?: string[];
  ssrExtraRoutes?: string[];
  transform?: (routes: RouteInfo[], context: BuildContext) => RouteInfo[];
}

export interface AdapterFactoryOptions {
  clientBuildDir?: string;
  serverBuildDir?: string;
  serverEntry?: string;
  routes?: string[];
}

export function createDefaultDetector(configFiles: string[]) {
  return async (context: BuildContext): Promise<boolean> => {
    return (await detectConfigFile(context.projectRoot, configFiles)) !== null;
  };
}

export function createDefaultBuildArtifactsGetter(
  name: string,
  buildDirs: BuildDirConfig,
  serverEntryFiles: string[],
  options: AdapterFactoryOptions
) {
  const { clientBuildDir, serverBuildDir, serverEntry } = options;

  return async (context: BuildContext): Promise<BuildArtifacts> => {
    const { projectRoot, isSSR, logger, viteConfig } = context;

    let clientDir: string | null = null;
    let serverDir: string | null = null;
    let serverEntryPath: string | null = null;

    const configParser = viteConfig
      ? new ViteConfigParser(viteConfig, projectRoot, { logger, serverEntryCandidates: serverEntryFiles })
      : null;

    if (clientBuildDir) {
      clientDir = path.join(projectRoot, clientBuildDir);
    } else if (configParser) {
      const configInfo = await configParser.parse();

      if (isSSR) {
        const clientInOutDir = path.join(configInfo.absoluteOutDir, "client");
        if (await pathExists(clientInOutDir)) {
          clientDir = clientInOutDir;
          logger.verbose(`Found client directory from Vite config: ${clientDir}`);
        } else {
          clientDir = await detectBuildDir(projectRoot, buildDirs.client);
        }
      } else {
        if (await pathExists(configInfo.absoluteOutDir)) {
          clientDir = configInfo.absoluteOutDir;
          logger.verbose(`Found client directory (SPA) from Vite config: ${clientDir}`);
        } else {
          clientDir = await detectBuildDir(projectRoot, buildDirs.client);
        }
      }
    } else {
      clientDir = await detectBuildDir(projectRoot, buildDirs.client);
    }

    if (isSSR && buildDirs.server) {
      if (configParser) {
        if (serverBuildDir) {
          serverDir = path.join(projectRoot, serverBuildDir);
        } else {
          serverDir = configParser.getServerDir();
        }

        if (!serverDir) {
          serverDir = await detectBuildDir(projectRoot, buildDirs.server);
        }

        if (serverEntry) {
          serverEntryPath = path.join(projectRoot, serverEntry);
        } else if (serverDir) {
          serverEntryPath = await configParser.findServerEntry(serverDir);
          if (serverEntryPath) {
            logger.verbose(`Using server entry from Vite config: ${serverEntryPath}`);
          }

          if (!serverEntryPath) {
            serverEntryPath = await detectServerEntry(serverDir, serverEntryFiles, { recursive: true, logger });
          }
        }
      } else {
        if (serverBuildDir) {
          serverDir = path.join(projectRoot, serverBuildDir);
        } else {
          serverDir = await detectBuildDir(projectRoot, buildDirs.server);
        }

        if (serverEntry) {
          serverEntryPath = path.join(projectRoot, serverEntry);
        } else if (serverDir) {
          serverEntryPath = await detectServerEntry(serverDir, serverEntryFiles, { recursive: true, logger });
        }
      }
    }

    logBuildArtifacts(logger, name, { clientDir, serverDir, serverEntry: serverEntryPath });

    return { clientDir, serverDir, serverEntry: serverEntryPath, assetsDir: clientDir };
  };
}

export function createGenerateRoutesHook(effectiveRouteConfig: RouteSourceConfig, fallbackRoutes: string[]) {
  return async (context: BuildContext): Promise<RouteInfo[]> => {
    const { projectRoot, isSSR, logger } = context;

    if (effectiveRouteConfig.sources && effectiveRouteConfig.sources.length > 0) {
      let parsedRoutes = await parseRoutesFromSources(projectRoot, effectiveRouteConfig.sources, { isSSR, logger });

      if (parsedRoutes.length > 0) {
        if (effectiveRouteConfig.transform) {
          parsedRoutes = effectiveRouteConfig.transform(parsedRoutes, context);
        }

        if (isSSR && effectiveRouteConfig.ssrExtraRoutes) {
          effectiveRouteConfig.ssrExtraRoutes.forEach((route) => {
            parsedRoutes.push({ path: route, isStatic: false, srcRoute: route });
          });
        }

        return parsedRoutes;
      }
    }

    const routeList = fallbackRoutes.map((route) => ({ path: route, isStatic: !isSSR, srcRoute: route }));

    if (isSSR && effectiveRouteConfig.ssrExtraRoutes) {
      effectiveRouteConfig.ssrExtraRoutes.forEach((route) => {
        routeList.push({ path: route, isStatic: false, srcRoute: route });
      });
    }

    return routeList;
  };
}

export function createGenerateConfigHook() {
  return async (context: BuildContext, routeList: RouteInfo[]): Promise<OutputConfig> => {
    const outputRoutes = convertRoutesToOutputRoutes(routeList);
    return createDefaultOutputConfig(outputRoutes, { isSSR: context.isSSR });
  };
}

export function createGenerateServerWrapperHook(wrapperConfig: ServerWrapperPreset) {
  return async (_context: BuildContext, wrapperCfg: ServerWrapperConfig): Promise<string> => {
    const resolved = resolvePreset(wrapperConfig);

    return generateServerWrapperCode({
      serverEntryPath: wrapperCfg.serverEntryPath,
      imports: resolved.imports,
      handlerSetup: resolved.setup,
      handlerCall: resolved.invoke,
    });
  };
}

export function createBeforeBundleHook(esbuildConfig: EsbuildConfig) {
  return async (context: BuildContext, bundleConfig: ServerBundleConfig): Promise<ServerBundleConfig> => {
    const absWorkingDir = typeof esbuildConfig.absWorkingDir === "function"
      ? esbuildConfig.absWorkingDir(context)
      : esbuildConfig.absWorkingDir;

    return {
      ...bundleConfig,
      external: esbuildConfig.external || bundleConfig.external,
      esbuildOptions: {
        ...bundleConfig.esbuildOptions,
        ...esbuildConfig.options,
        ...(absWorkingDir ? { absWorkingDir } : {}),
      },
    };
  };
}
