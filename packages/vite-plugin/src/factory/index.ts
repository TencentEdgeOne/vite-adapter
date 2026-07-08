/**
 * Adapter Factory - Simplifies framework adapter creation with declarative configuration
 */

import type { FrameworkAdapter, ServerWrapperPreset } from "../types.js";
import { SERVER_WRAPPER_PRESETS, resolvePreset } from "./presets.js";
import {
  createDefaultDetector,
  createDefaultBuildArtifactsGetter,
  createGenerateRoutesHook,
  createGenerateConfigHook,
  createGenerateServerWrapperHook,
  createBeforeBundleHook,
  type BuildDirConfig,
  type RouteSourceConfig,
  type AdapterFactoryOptions,
} from "./hooks.js";

export {
  SERVER_WRAPPER_PRESETS,
  createServerWrapperPreset,
  extendServerWrapperPresets,
  resolvePreset,
  createWebHandlerPreset,
  createSSRRenderPreset,
  createAutoDetectPreset,
  WEB_HANDLER_EXPORTS,
  SSR_RENDER_EXPORTS,
  type ExtendedPresetsResult,
  type PresetName,
} from "./presets.js";

export {
  combineDetectors,
  createConfigDetector,
  createBuildDirDetector,
  createDependencyDetector,
} from "./detectors.js";

export {
  type BuildDirConfig,
  type RouteSourceConfig,
  type AdapterFactoryOptions,
} from "./hooks.js";

// Re-export types from types.ts
export type { EsbuildConfig, ServerWrapperPreset, HandlerMode } from "../types.js";

export interface AdapterFactoryConfig {
  name: string;
  configFiles: string[];
  buildDirs: BuildDirConfig;
  serverEntryFiles?: string[];
  serverWrapper?: keyof typeof SERVER_WRAPPER_PRESETS | ServerWrapperPreset;
  routeConfig?: RouteSourceConfig;
  defaultRoutes?: string[];
  ssrExtraRoutes?: string[];
}

export function createFrameworkAdapter(
  config: AdapterFactoryConfig,
  options: AdapterFactoryOptions = {},
  overrides?: Partial<FrameworkAdapter>
): FrameworkAdapter {
  const {
    name,
    configFiles,
    buildDirs,
    serverEntryFiles = ["index.js", "index.mjs", "entry.js", "main.js"],
    serverWrapper = "autoDetect",
    routeConfig,
    defaultRoutes = ["/"],
    ssrExtraRoutes = [],
  } = config;

  const { routes = routeConfig?.defaultRoutes || defaultRoutes } = options;

  const effectiveRouteConfig: RouteSourceConfig = {
    sources: routeConfig?.sources,
    defaultRoutes: routeConfig?.defaultRoutes || defaultRoutes,
    ssrExtraRoutes: routeConfig?.ssrExtraRoutes || ssrExtraRoutes,
    transform: routeConfig?.transform,
  };

  // Resolve preset name to preset object
  const wrapperConfig: ServerWrapperPreset =
    typeof serverWrapper === "string"
      ? SERVER_WRAPPER_PRESETS[serverWrapper]
      : serverWrapper;

  // Resolve to normalized form for esbuildConfig check
  const resolvedPreset = resolvePreset(wrapperConfig);

  const baseAdapter: FrameworkAdapter = {
    name,
    detect: createDefaultDetector(configFiles),
    getBuildArtifacts: createDefaultBuildArtifactsGetter(name, buildDirs, serverEntryFiles, options),
    hooks: {
      generateRoutes: createGenerateRoutesHook(effectiveRouteConfig, routes),
      generateConfig: createGenerateConfigHook(),
      generateServerWrapper: createGenerateServerWrapperHook(wrapperConfig),
      ...(resolvedPreset.esbuildConfig ? { beforeBundle: createBeforeBundleHook(resolvedPreset.esbuildConfig) } : {}),
    },
  };

  if (overrides) {
    return {
      ...baseAdapter,
      ...overrides,
      name: overrides.name || baseAdapter.name,
      hooks: { ...baseAdapter.hooks, ...overrides.hooks },
    };
  }

  return baseAdapter;
}

export function createStatefulAdapter<TState extends object>(
  initialState: TState,
  factory: (state: TState) => FrameworkAdapter
): FrameworkAdapter {
  return factory({ ...initialState });
}
