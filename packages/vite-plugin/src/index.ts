/**
 * EdgeOne Vite Plugin Adapter - Core exports
 */

export { createCoreAdapter, default } from "./core.js";

export {
  bundleServerCode,
  createServerWrapper,
  cleanupWrapper,
  createEsmInteropPlugin,
  detectPnpmProject,
} from "./bundler.js";

export type { EsmInteropPluginOptions } from "./bundler.js";

export {
  ViteConfigParser,
  createViteConfigParser,
  parseViteConfig,
} from "./vite-config-parser.js";

export {
  createLogger,
  logBuildArtifacts,
  pathExists,
  copyDirectory,
  ensureDirectory,
  readFile,
  writeFile,
  deleteFile,
  listFiles,
  detectConfigFile,
  detectBuildDir,
  detectServerEntry,
  loadConfigFile,
  normalizeRoutePath,
  createDefaultOutputConfig,
  NODE_REQUEST_CONVERTER_CODE,
  generateServerWrapperCode,
} from "./utils.js";

export {
  createFrameworkAdapter,
  createStatefulAdapter,
  combineDetectors,
  createConfigDetector,
  createBuildDirDetector,
  createDependencyDetector,
  SERVER_WRAPPER_PRESETS,
  extendServerWrapperPresets,
  createServerWrapperPreset,
  resolvePreset,
  createWebHandlerPreset,
  createSSRRenderPreset,
  createAutoDetectPreset,
  WEB_HANDLER_EXPORTS,
  SSR_RENDER_EXPORTS,
} from "./factory/index.js";

export {
  isDynamicRoute,
  isCatchAllRoute,
  routeToRegex,
  sortRoutesByPriority,
  addRegexToRoutes,
  convertRoutesToOutputRoutes,
  parseRouteTreeContent,
  parseRouteTreeFile,
  scanRoutesDirectory,
  scanRoutesFromDirectories,
  loadServerBuildRoutes,
  flattenRouteTree,
  parseRoutesFromSources,
  toRouteInfo,
  toRouteInfoArray,
} from "./route/index.js";

export type {
  RouteInfo,
  OutputRoute,
  OutputConfig,
  BuildContext,
  Logger,
  BuildArtifacts,
  ServerWrapperConfig,
  ServerBundleConfig,
  EsbuildConfig,
  ServerWrapperPreset,
  HandlerMode,
  BeforeBuildHook,
  AfterBuildHook,
  BeforeBundleHook,
  AfterBundleHook,
  GenerateRoutesHook,
  GenerateConfigHook,
  GenerateServerWrapperHook,
  AdapterHooks,
  FrameworkAdapter,
  CoreAdapterOptions,
  ViteAdapterOptions,
  ReactRouterAdapterOptions,
  TanStackStartAdapterOptions,
  CreateAdapterPlugin,
} from "./types.js";

export type { ServerWrapperGeneratorOptions } from "./utils.js";

export type {
  ViteConfigInfo,
  ViteConfigParserOptions,
} from "./vite-config-parser.js";

export type {
  PresetName,
  BuildDirConfig,
  AdapterFactoryConfig,
  AdapterFactoryOptions,
  RouteSourceConfig,
  ExtendedPresetsResult,
} from "./factory/index.js";

export type {
  RouteNode,
  RouteParserConfig,
  RouteTreeParserOptions,
  ServerBuildRouteSource,
  RouteTreeFileSource,
  DirectoryScanSource,
  RouteSource,
  InternalRouteInfo,
  FlattenRouteTreeOptions,
  RouteSyntax,
  RouteToRegexOptions,
} from "./route/index.js";
