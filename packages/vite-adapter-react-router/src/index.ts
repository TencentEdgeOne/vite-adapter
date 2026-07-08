/**
 * EdgeOne adapter for React Router v7 (SSR/SPA/Prerendering)
 */

import type { Plugin } from "vite";
import path from "path";
import {
  createCoreAdapter,
  createStatefulAdapter,
  resolvePreset,
  pathExists,
  detectConfigFile,
  loadConfigFile,
  loadServerBuildRoutes,
  flattenRouteTree,
  generateServerWrapperCode,
  createDefaultOutputConfig,
  convertRoutesToOutputRoutes,
  logBuildArtifacts,
  type BuildContext,
  type BuildArtifacts,
  type RouteInfo,
  type OutputConfig,
  type FrameworkAdapter,
  type ReactRouterAdapterOptions,
  type ServerWrapperConfig,
  type RouteNode,
  type ServerWrapperPreset,
} from "@edgeone/vite-core";

const REACT_ROUTER_SERVER_PRESET: ServerWrapperPreset = {
  imports: `import { createRequestHandler } from "react-router";`,
  setup: `
const {
  routes, assets, assetsBuildDirectory, basename,
  entry, future, isSpaMode, publicPath, routeDiscovery, ssr
} = serverExports;

const buildConfig = {
  assets, assetsBuildDirectory, basename, entry, future,
  isSpaMode, publicPath, routes, routeDiscovery, ssr
};

const requestHandler = createRequestHandler(buildConfig);`,
  invoke: "requestHandler(webRequest, ...args)",
};

/** Generate .data routes for React Router's Single Fetch */
function generateDataRoute(
  route: RouteNode,
  routePath: string,
  isStatic: boolean
): RouteInfo[] {
  if (isStatic || (!route.hasLoader && !route.hasAction)) return [];
  if (routePath === "/") return [{ path: "/_root.data", isStatic: false }];
  if (routePath) return [{ path: `${routePath}.data`, isStatic: false }];
  return [];
}

interface ServerBuildExports {
  routes: Record<string, RouteNode>;
  serverManifest: Record<string, unknown>;
  isSpaMode: boolean;
  ssr: boolean;
  basename: string;
  publicPath: string;
  entry: unknown;
  future: Record<string, boolean>;
  assetsBuildDirectory: string;
  routeDiscovery: unknown;
}

interface ReactRouterConfig {
  buildDirectory?: string;
  serverBuildFile?: string;
  serverModuleFormat?: "esm" | "cjs";
  ssr?: boolean;
  prerender?:
    | boolean
    | string[]
    | ((args: {
        getStaticPaths: () => string[];
      }) => string[] | Promise<string[]>);
}

export interface ReactRouterEdgeoneAdapterOptions
  extends ReactRouterAdapterOptions {}

interface AdapterState {
  isSSR: boolean;
  isSpaMode: boolean;
  serverBuild: ServerBuildExports | null;
  config: ReactRouterConfig | null;
}

function createReactRouterAdapter(
  _options: ReactRouterEdgeoneAdapterOptions
): FrameworkAdapter {
  return createStatefulAdapter<AdapterState>(
    { isSSR: true, isSpaMode: false, serverBuild: null, config: null },
    (state) => ({
      name: "react-router",

      async detect(context: BuildContext): Promise<boolean> {
        const { projectRoot, logger } = context;

        const configPath = await detectConfigFile(projectRoot, [
          "react-router.config.ts",
          "react-router.config.js",
        ]);

        if (configPath) {
          logger.verbose("Found React Router config:", configPath);
          state.config = await loadConfigFile<ReactRouterConfig>(configPath);

          if (state.config?.ssr === false) {
            state.isSSR = false;
            state.isSpaMode = true;
          } else if (state.config?.ssr === true) {
            state.isSSR = true;
            state.isSpaMode = false;
          }
          return true;
        }

        const buildDir = state.config?.buildDirectory || "build";
        const buildPath = path.join(projectRoot, buildDir, "client");
        return pathExists(buildPath);
      },

      async getBuildArtifacts(context: BuildContext): Promise<BuildArtifacts> {
        const { projectRoot, logger } = context;

        const buildDir = state.config?.buildDirectory || "build";
        const serverBuildFile = state.config?.serverBuildFile || "index.js";

        const clientDir = path.join(projectRoot, buildDir, "client");
        const serverDir = path.join(projectRoot, buildDir, "server");
        const serverEntry = path.join(serverDir, serverBuildFile);

        const hasClient = await pathExists(clientDir);
        const hasServer = await pathExists(serverEntry);

        if (!hasServer) {
          state.isSSR = false;
          state.isSpaMode = true;
        } else {
          const serverBuild = await loadServerBuildRoutes<ServerBuildExports>(
            serverEntry,
            logger
          );
          if (serverBuild) {
            state.serverBuild = serverBuild;
            if (state.config?.ssr === undefined) {
              state.isSSR = serverBuild.ssr !== false;
              state.isSpaMode = serverBuild.isSpaMode === true;
            }
          }
        }

        const needsServer = state.isSSR && !state.isSpaMode;

        logBuildArtifacts(logger, "React Router", {
          clientDir: hasClient ? clientDir : null,
          serverDir: needsServer && hasServer ? serverDir : null,
          serverEntry: needsServer && hasServer ? serverEntry : null,
        });

        return {
          clientDir: hasClient ? clientDir : null,
          serverDir: needsServer && hasServer ? serverDir : null,
          serverEntry: needsServer && hasServer ? serverEntry : null,
          assetsDir: hasClient ? clientDir : null,
        };
      },

      hooks: {
        async generateRoutes(context: BuildContext): Promise<RouteInfo[]> {
          const { projectRoot, logger } = context;

          if (!state.serverBuild) {
            const buildDir = state.config?.buildDirectory || "build";
            const serverBuildFile = state.config?.serverBuildFile || "index.js";
            const serverEntry = path.join(
              projectRoot,
              buildDir,
              "server",
              serverBuildFile
            );

            if (await pathExists(serverEntry)) {
              state.serverBuild =
                await loadServerBuildRoutes<ServerBuildExports>(
                  serverEntry,
                  logger
                );
            }
          }

          if (state.serverBuild?.routes) {
            const routes = flattenRouteTree(state.serverBuild.routes, {
              isSSR: state.isSSR,
              isSpaMode: state.isSpaMode,
              onRouteProcessed: generateDataRoute,
            });

            if (state.isSSR && !state.isSpaMode) {
              routes.push({ path: "/__manifest", isStatic: false });
            }

            logger.verbose(
              `Generated ${routes.length} routes from server build`
            );
            return routes;
          }

          logger.warn("Cannot get routes from server build, using default");
          return [
            {
              path: "/",
              isStatic: state.isSpaMode || !state.isSSR,
              srcRoute: "/",
            },
          ];
        },

        async generateConfig(
          _context: BuildContext,
          routes: RouteInfo[]
        ): Promise<OutputConfig> {
          const outputRoutes = convertRoutesToOutputRoutes(routes);
          return createDefaultOutputConfig(outputRoutes, { isSSR: state.isSSR });
        },

        generateServerWrapper(
          _context: BuildContext,
          config: ServerWrapperConfig
        ): string {
          const resolved = resolvePreset(REACT_ROUTER_SERVER_PRESET);
          return generateServerWrapperCode({
            serverEntryPath: config.serverEntryPath,
            imports: resolved.imports,
            handlerSetup: resolved.setup,
            handlerCall: resolved.invoke,
          });
        },
      },
    })
  );
}

export function edgeoneReactRouterAdapter(
  options: ReactRouterEdgeoneAdapterOptions = {}
): Plugin {
  return createCoreAdapter({
    ...options,
    adapter: createReactRouterAdapter(options),
  });
}

export default edgeoneReactRouterAdapter;
export { edgeoneReactRouterAdapter as edgeoneAdapter };

export type {
  ReactRouterAdapterOptions,
  RouteInfo,
  OutputConfig,
  BuildContext,
  BuildArtifacts,
} from "@edgeone/vite-core";
