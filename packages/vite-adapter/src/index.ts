/**
 * EdgeOne adapter for standard Vite projects (SPA/SSR/Vike)
 */

import type { Plugin, ResolvedConfig } from "vite";
import path from "path";
import fs from "fs/promises";
import {
  createCoreAdapter,
  createFrameworkAdapter,
  extendServerWrapperPresets,
  createEsmInteropPlugin,
  pathExists,
  listFiles,
  normalizeRoutePath,
  type ViteAdapterOptions,
  type ServerWrapperPreset,
  type BuildContext,
  type RouteInfo,
  type PresetName,
} from "@edgeone/vite-core";

/**
 * Detect if Vike framework is being used by checking Vite plugins
 */
function detectVikeFromPlugins(config: ResolvedConfig): boolean {
  return config.plugins.some(
    (p) => p.name === "vike" || p.name.startsWith("vike:")
  );
}

/**
 * ESM interop mappings for vike and related packages.
 * These packages have wrapper files that incorrectly re-export non-existent default exports.
 */
const VIKE_ESM_INTEROP_MAPPINGS: Record<string, string> = {
  "vike/server": "vike/dist/server/runtime/index.js",
  "vike/__internal": "vike/dist/server/__internal/index.js",
  "vike/abort": "vike/dist/shared-server-client/abort.js",
  "vike/getPageContext": "vike/dist/server/runtime/getPageContext.js",
  "@brillout/json-serializer/parse": "@brillout/json-serializer/dist/parse.js",
  "@brillout/json-serializer/stringify":
    "@brillout/json-serializer/dist/stringify.js",
};

const vikePreset: ServerWrapperPreset = {
  imports: `import { renderPage } from 'vike/server';
import 'react-streaming/dist/server/index.web-only.js';`,
  setup: `
async function handleVikeRequest(request) {
  try {
    const reqUrl = new URL(request.url);
    const pageContextInit = {
      urlOriginal: reqUrl.pathname + reqUrl.search,
      headersOriginal: Object.fromEntries(request.headers.entries()),
    };

    const pageContext = await renderPage(pageContextInit);
    
    if (!pageContext.httpResponse) {
      return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    }

    const { statusCode, headers } = pageContext.httpResponse;
    const responseHeaders = new Headers();
    headers.forEach(([name, value]) => responseHeaders.set(name, value));

    const body = typeof pageContext.httpResponse.getReadableWebStream === 'function'
      ? pageContext.httpResponse.getReadableWebStream()
      : pageContext.httpResponse.body;

    return new Response(body, { status: statusCode, headers: responseHeaders });
  } catch (error) {
    console.error('Vike render error:', error);
    return new Response('Internal Server Error: ' + error.message, { status: 500, headers: { 'Content-Type': 'text/plain' } });
  }
}`,
  invoke: "handleVikeRequest(webRequest)",
  esbuildConfig: {
    options: {
      plugins: [
        createEsmInteropPlugin({ mappings: VIKE_ESM_INTEROP_MAPPINGS }),
      ],
    },
  },
};

const extendedPresets = extendServerWrapperPresets({ vike: vikePreset });
const presets = extendedPresets.presets;
const resolvePreset = extendedPresets.resolvePreset;

export const SERVER_WRAPPER_PRESETS: Record<string, ServerWrapperPreset> =
  presets;

export type ServerWrapperPresetName = keyof typeof presets;

export interface ViteEdgeoneAdapterOptions extends ViteAdapterOptions {
  clientBuildDir?: string;
  serverBuildDir?: string;
  serverEntry?: string;
  routes?: string[];
  serverWrapper?: ServerWrapperPresetName | ServerWrapperPreset;
}

const VIKE_PAGE_FILE = "+Page";
const VIKE_LAYOUT_DIRS = ["_default", "_error"];
const VIKE_PARAM_PREFIX = "@";
const VIKE_INDEX_DIRS = ["index"];

async function scanVikeRoutes(
  dir: string,
  basePath: string = "/"
): Promise<RouteInfo[]> {
  const routes: RouteInfo[] = [];

  async function scanRecursive(
    currentDir: string,
    currentPath: string
  ): Promise<void> {
    let entries: string[];
    try {
      entries = await listFiles(currentDir);
    } catch {
      return;
    }

    const hasPageFile = entries.some((entry) =>
      entry.startsWith(VIKE_PAGE_FILE)
    );
    if (hasPageFile) {
      const routePath = currentPath || "/";
      routes.push({ path: routePath, isStatic: false, srcRoute: routePath });
    }

    for (const entry of entries) {
      const entryPath = path.join(currentDir, entry);
      let stat;
      try {
        stat = await fs.stat(entryPath);
      } catch {
        continue;
      }

      if (!stat.isDirectory()) continue;
      if (VIKE_LAYOUT_DIRS.includes(entry)) continue;

      let routeSegment = entry;
      if (entry.startsWith(VIKE_PARAM_PREFIX)) {
        routeSegment = `:${entry.slice(VIKE_PARAM_PREFIX.length)}`;
      } else if (VIKE_INDEX_DIRS.includes(entry)) {
        routeSegment = "";
      }

      const nextPath =
        currentPath === "/" && routeSegment === ""
          ? "/"
          : currentPath === "/"
          ? `/${routeSegment}`
          : routeSegment === ""
          ? currentPath
          : `${currentPath}/${routeSegment}`;
      await scanRecursive(entryPath, normalizeRoutePath(nextPath));
    }
  }

  await scanRecursive(dir, basePath);
  return routes;
}

async function createVikeGenerateRoutesHook(
  candidateDirs: string[],
  fallbackRoutes: string[]
): Promise<(context: BuildContext) => Promise<RouteInfo[]>> {
  return async (context: BuildContext): Promise<RouteInfo[]> => {
    const { projectRoot, logger } = context;

    for (const relativeDir of candidateDirs) {
      const dir = path.join(projectRoot, relativeDir);
      if (await pathExists(dir)) {
        const routes = await scanVikeRoutes(dir);
        if (routes.length > 0) {
          logger.verbose(
            `Scanned ${routes.length} Vike routes from ${relativeDir}`
          );
          return routes;
        }
      }
    }

    return fallbackRoutes.map((route) => ({
      path: route,
      isStatic: false,
      srcRoute: route,
    }));
  };
}

export function edgeoneViteAdapter(
  options: ViteEdgeoneAdapterOptions = {}
): Plugin {
  const {
    clientBuildDir,
    serverBuildDir,
    serverEntry,
    routes,
    serverWrapper, // No default - will be auto-detected if not specified
    ...coreOptions
  } = options;

  // Store detected/resolved wrapper name
  let resolvedWrapperName: ServerWrapperPresetName | "custom" = "ssrRender";

  // Store the real closeBundle handler
  let realCloseBundle: (() => Promise<void>) | undefined;

  // Create adapter lazily after framework detection
  const createAdapter = (isVike: boolean) => {
    const presetArg: ServerWrapperPreset | PresetName | "vike" =
      resolvedWrapperName === "custom"
        ? (serverWrapper as ServerWrapperPreset)
        : resolvedWrapperName === "vike"
        ? "vike"
        : (resolvedWrapperName as PresetName);
    const wrapper = resolvePreset(presetArg);

    return createFrameworkAdapter(
      {
        name: "vite",
        configFiles: ["vite.config.ts", "vite.config.js", "vite.config.mjs"],
        buildDirs: {
          client: ["dist/client", "dist", "build"],
          server: ["dist/server", "server"],
        },
        serverEntryFiles: [
          "entry-server.js",
          "entry-server.mjs",
          "entry.js",
          "entry.mjs",
          "index.js",
          "index.mjs",
        ],
        serverWrapper: wrapper,
        defaultRoutes: ["/"],
      },
      { clientBuildDir, serverBuildDir, serverEntry, routes },
      isVike
        ? {
            hooks: {
              generateRoutes: async (context: BuildContext) => {
                const hook = await createVikeGenerateRoutesHook(
                  ["pages"],
                  ["/"]
                );
                return hook(context);
              },
            },
          }
        : undefined
    );
  };

  // Get the base plugin first
  const basePlugin = createCoreAdapter({ ...coreOptions, adapter: undefined });

  return {
    ...basePlugin,
    name: "vite-adapter",

    configResolved(config) {
      // Determine serverWrapper: user config > auto-detect > default
      if (serverWrapper) {
        // User explicitly specified
        if (typeof serverWrapper === "string") {
          resolvedWrapperName = serverWrapper as ServerWrapperPresetName;
        } else {
          resolvedWrapperName = "custom";
        }
      } else {
        // Auto-detect framework
        const hasVike = detectVikeFromPlugins(config);
        if (hasVike) {
          resolvedWrapperName = "vike";
          console.log(
            "[EdgeOne] Auto-detected Vike framework, using vike preset"
          );
        } else {
          resolvedWrapperName = "ssrRender";
        }
      }

      const isVike = resolvedWrapperName === "vike";
      const adapter = createAdapter(isVike);

      // Create the real plugin with detected adapter
      const realPlugin = createCoreAdapter({ ...coreOptions, adapter });

      // Store the closeBundle handler in closure variable
      realCloseBundle = (realPlugin as any).closeBundle;

      // Call base configResolved if exists
      if (typeof (realPlugin as any).configResolved === "function") {
        (realPlugin as any).configResolved(config);
      }
    },

    async closeBundle() {
      // Delegate to the real plugin's closeBundle
      if (typeof realCloseBundle === "function") {
        return realCloseBundle();
      }
    },
  };
}

export default edgeoneViteAdapter;

// Re-export for convenience
export { VIKE_ESM_INTEROP_MAPPINGS, createEsmInteropPlugin };

export type {
  ViteAdapterOptions,
  RouteInfo,
  OutputConfig,
  BuildContext,
  BuildArtifacts,
  ServerWrapperPreset,
  EsbuildConfig,
  EsmInteropPluginOptions,
} from "@edgeone/vite-core";
