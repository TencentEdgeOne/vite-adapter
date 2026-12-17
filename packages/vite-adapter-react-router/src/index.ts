/**
 * EdgeOne adapter for React Router v7 / v8 framework mode (SSR/SPA/Prerendering)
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
  isDynamicRoute,
  routeToRegex,
  sortRoutesByPriority,
  logBuildArtifacts,
  type BuildContext,
  type BuildArtifacts,
  type RouteInfo,
  type OutputConfig,
  type OutputRoute,
  type FrameworkAdapter,
  type ReactRouterAdapterOptions,
  type ServerWrapperConfig,
  type RouteNode,
  type ServerWrapperPreset,
} from "@edgeone/vite-core";

/**
 * The server build module already has the `ServerBuild` shape expected by
 * `createRequestHandler`, so it is passed through whole. Picking fields by hand
 * drops the ones newer versions rely on (`allowedActionOrigins`, `prerender`,
 * `unstable_apiOnly`, ...).
 *
 * Only the request is forwarded. The EdgeOne runtime calls the handler as
 * `handler(req, context)` with a plain object, but with middleware (always on
 * in v8, `future.v8_middleware` in v7) React Router rejects any context that
 * is not a `RouterContextProvider` and answers every request with a 500.
 */
const REACT_ROUTER_SERVER_PRESET: ServerWrapperPreset = {
  imports: `import { createRequestHandler } from "react-router";`,
  setup: `const requestHandler = createRequestHandler(serverExports);`,
  invoke: "requestHandler(webRequest)",
};

const DEFAULT_MANIFEST_PATH = "/__manifest";

interface ServerBuildExports {
  routes: Record<string, RouteNode>;
  isSpaMode: boolean;
  ssr: boolean;
  basename?: string;
  publicPath: string;
  entry: unknown;
  future: Record<string, unknown>;
  assetsBuildDirectory: string;
  routeDiscovery?: { mode?: "lazy" | "initial"; manifestPath?: string };
  unstable_apiOnly?: boolean;
}

interface ReactRouterConfig {
  buildDirectory?: string;
  serverBuildFile?: string;
  serverModuleFormat?: "esm" | "cjs";
  // Only checked for presence: the platform deploys one server function, so any
  // bundle-splitting function is rejected in getBuildArtifacts().
  serverBundles?: (args: { branch: Array<{ id: string }> }) => string;
  ssr?: boolean | "unstable_api-only";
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

/** Join the router basename and an app path into a URL path */
function withBasename(basename: string | undefined, routePath: string): string {
  const base = !basename || basename === "/" ? "" : basename.replace(/\/+$/, "");
  if (!base) return routePath;
  return routePath === "/" ? base : `${base}${routePath}`;
}

function escapeRegex(str: string): string {
  return str.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

/**
 * Build the `src` pattern of a page route, also matching its Single Fetch
 * data URLs:
 * - v7: `/about.data`, `/_root.data` (root)
 * - v8 (trailing-slash aware): `/about.data`, `/about/_.data`, `/_.data` (root)
 */
function pageRouteSrc(routePath: string, isRoot: boolean): string {
  const body = isDynamicRoute(routePath)
    ? routeToRegex(routePath, { anchored: false, trailingSlashOptional: false })
    : escapeRegex(routePath);

  if (routePath === "/") return "^/(?:_root\\.data|_\\.data)?$";

  const rootData = isRoot ? "|/_root\\.data" : "";
  return `^${body}(?:/|\\.data|/_\\.data${rootData})?$`;
}

/** Resolve an output directory configured for a Vite environment */
function getEnvironmentOutDir(
  context: BuildContext,
  environmentName: string
): string | null {
  const environments = (
    context.viteConfig as unknown as {
      environments?: Record<string, { build?: { outDir?: string } }>;
    }
  )?.environments;
  const outDir = environments?.[environmentName]?.build?.outDir;
  if (!outDir) return null;
  return path.isAbsolute(outDir) ? outDir : path.join(context.projectRoot, outDir);
}

async function firstExisting(candidates: (string | null)[]): Promise<string | null> {
  for (const candidate of candidates) {
    if (candidate && (await pathExists(candidate))) return candidate;
  }
  return null;
}

function createReactRouterAdapter(
  _options: ReactRouterEdgeoneAdapterOptions
): FrameworkAdapter {
  return createStatefulAdapter<AdapterState>(
    { isSSR: true, isSpaMode: false, serverBuild: null, config: null },
    (state) => {
      function getManifestUrl(): string | null {
        const discovery = state.serverBuild?.routeDiscovery;
        if (discovery?.mode === "initial") return null;
        return withBasename(
          state.serverBuild?.basename,
          discovery?.manifestPath || DEFAULT_MANIFEST_PATH
        );
      }

      return {
        name: "react-router",

        async detect(context: BuildContext): Promise<boolean> {
          const { projectRoot, logger } = context;

          const configPath = await detectConfigFile(projectRoot, [
            "react-router.config.ts",
            "react-router.config.js",
            "react-router.config.mts",
            "react-router.config.mjs",
          ]);

          if (configPath) {
            logger.verbose("Found React Router config:", configPath);
            state.config = await loadConfigFile<ReactRouterConfig>(
              configPath,
              logger
            );
            return true;
          }

          const buildDir = state.config?.buildDirectory || "build";
          const buildPath = path.join(projectRoot, buildDir, "client");
          return pathExists(buildPath);
        },

        async getBuildArtifacts(context: BuildContext): Promise<BuildArtifacts> {
          const { projectRoot, logger } = context;

          // `serverBundles` makes React Router emit build/server/<bundleId>/index.js
          // instead of a single build/server/index.js. The EdgeOne platform deploys
          // one ssr-node function, so continuing would silently ship static assets
          // with no SSR handler (and no config.json). Fail loudly instead.
          if (state.config?.serverBundles) {
            throw new Error(
              "[@edgeone/react-router] `serverBundles` is not supported by the EdgeOne adapter: " +
                "it emits several server entries, but EdgeOne deploys a single ssr-node function. " +
                "Remove `serverBundles` from react-router.config.* (or deploy one app per bundle).",
            );
          }

          const buildDir = state.config?.buildDirectory || "build";
          const serverBuildFile = state.config?.serverBuildFile || "index.js";

          // `buildDirectory` first; environment output dirs cover projects that
          // override them (React Router v8 reads the resolved environment dirs).
          const clientDir = await firstExisting([
            path.join(projectRoot, buildDir, "client"),
            getEnvironmentOutDir(context, "client"),
          ]);
          const serverDir = await firstExisting([
            path.join(projectRoot, buildDir, "server"),
            getEnvironmentOutDir(context, "ssr"),
          ]);
          const serverEntry = serverDir
            ? path.join(serverDir, serverBuildFile)
            : null;
          const hasServer = !!serverEntry && (await pathExists(serverEntry));

          // Recompute on every pass: with the Vite Environment API the core may
          // run once after the client build and again after the server build.
          state.serverBuild = hasServer
            ? await loadServerBuildRoutes<ServerBuildExports>(serverEntry!, logger)
            : null;

          const configSsr = state.config?.ssr;
          if (configSsr === false) {
            state.isSSR = false;
            state.isSpaMode = true;
          } else if (configSsr === true || configSsr === "unstable_api-only") {
            state.isSSR = true;
            state.isSpaMode = false;
          } else if (state.serverBuild) {
            state.isSSR = state.serverBuild.ssr !== false;
            state.isSpaMode = state.serverBuild.isSpaMode === true;
          } else {
            state.isSSR = false;
            state.isSpaMode = true;
          }

          const needsServer = state.isSSR && !state.isSpaMode && hasServer;

          const artifacts: BuildArtifacts = {
            clientDir,
            serverDir: needsServer ? serverDir : null,
            serverEntry: needsServer ? serverEntry : null,
            assetsDir: clientDir,
          };

          logBuildArtifacts(logger, "React Router", artifacts);
          return artifacts;
        },

        hooks: {
          async generateRoutes(context: BuildContext): Promise<RouteInfo[]> {
            const { logger } = context;

            if (!state.serverBuild?.routes) {
              logger.warn("Cannot get routes from server build, using default");
              return [
                {
                  path: "/",
                  isStatic: state.isSpaMode || !state.isSSR,
                  srcRoute: "/",
                },
              ];
            }

            const basename = state.serverBuild.basename;
            const routes = flattenRouteTree(state.serverBuild.routes, {
              isSSR: state.isSSR,
              isSpaMode: state.isSpaMode,
            }).map((route) => {
              const fullPath = withBasename(basename, route.path);
              return { ...route, path: fullPath, srcRoute: fullPath };
            });

            const manifestUrl = getManifestUrl();
            if (state.isSSR && !state.isSpaMode && manifestUrl) {
              routes.push({
                path: manifestUrl,
                isStatic: false,
                srcRoute: manifestUrl,
              });
            }

            logger.verbose(`Generated ${routes.length} routes from server build`);
            return routes;
          },

          async generateConfig(
            _context: BuildContext,
            routes: RouteInfo[]
          ): Promise<OutputConfig> {
            const manifestUrl = getManifestUrl();
            const rootPath = withBasename(state.serverBuild?.basename, "/");

            const outputRoutes: OutputRoute[] = sortRoutesByPriority(routes).map(
              (route) => {
                const routePath = route.srcRoute || route.path;
                if (routePath === manifestUrl) {
                  return { src: `^${escapeRegex(routePath)}/?$` };
                }
                return { src: pageRouteSrc(routePath, routePath === rootPath) };
              }
            );

            return createDefaultOutputConfig(outputRoutes, {
              isSSR: state.isSSR,
            });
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
      };
    }
  );
}

export function edgeoneReactRouterAdapter(
  options: ReactRouterEdgeoneAdapterOptions = {}
): Plugin {
  return createCoreAdapter({
    ...options,
    // React Router v8 (and v7 with `future.v8_viteEnvironmentApi`) prerenders
    // in a post `buildApp` hook, after every environment's closeBundle, so the
    // prerendered files must be copied again once the app build finishes.
    postBuildAssetSync: options.postBuildAssetSync ?? true,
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
