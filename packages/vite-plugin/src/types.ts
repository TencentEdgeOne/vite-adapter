/**
 * EdgeOne Vite Plugin Adapter - Type Definitions
 */

import type { Plugin, ResolvedConfig } from "vite";

/** Route information for deployment */
export interface RouteInfo {
  /** Route path pattern, e.g. "/" or "/about" or "/*" */
  path: string;
  /** Whether this is a static content route */
  isStatic: boolean;
  /** Source route pattern for dynamic route mapping */
  srcRoute?: string;
  /** Regular expression pattern for matching dynamic routes */
  regex?: string;
}

/** Single route entry in Build Output API v3 config.json */
export interface OutputRoute {
  /** RE2 regex pattern to match request path */
  src?: string;
  /** Rewrite destination path */
  dest?: string;
  /** Response headers to set */
  headers?: Record<string, string>;
  /** HTTP status code (for redirects) */
  status?: number;
  /** HTTP methods to match */
  methods?: string[];
  /** Continue matching subsequent routes after this one */
  continue?: boolean;
  /** Phase separator: splits pre-processing routes from dynamic routes */
  handle?: "filesystem" | "miss" | "hit" | "rewrite" | "error";
}

/** Build Output API v3 config.json structure */
export interface OutputConfig {
  version: 3;
  routes: OutputRoute[];
}



/** Build context passed to hooks */
export interface BuildContext {
  projectRoot: string;
  outputDir: string;
  isSSR: boolean;
  viteConfig: ResolvedConfig;
  logger: Logger;
}

/** Logger interface */
export interface Logger {
  log: (message: string, ...args: unknown[]) => void;
  verbose: (message: string, ...args: unknown[]) => void;
  warn: (message: string, ...args: unknown[]) => void;
  error: (message: string, ...args: unknown[]) => void;
}

/** Build artifacts information */
export interface BuildArtifacts {
  clientDir: string | null;
  serverDir: string | null;
  serverEntry: string | null;
  assetsDir: string | null;
}

/** Server wrapper configuration */
export interface ServerWrapperConfig {
  serverEntryPath: string;
  wrapperTemplate?: string;
  exports?: string[];
  banner?: string;
}

/** esbuild bundle configuration */
export interface ServerBundleConfig {
  entryPoints: string[];
  outfile: string;
  external?: string[];
  esbuildOptions?: Record<string, unknown>;
}

/** Esbuild configuration for adapter factory */
export interface EsbuildConfig {
  absWorkingDir?: string | ((context: BuildContext) => string);
  external?: string[];
  options?: Record<string, unknown>;
}

export type HandlerMode = 'web' | 'ssr' | 'auto';

export interface ServerWrapperPreset {
  exports?: string | string[];
  mode?: HandlerMode;
  imports?: string;
  setup?: string;
  invoke?: string;
  esbuildConfig?: EsbuildConfig;
}

/** Hook called before build starts */
export type BeforeBuildHook = (context: BuildContext) => Promise<void> | void;

/** Hook called after build artifacts are detected */
export type AfterBuildHook = (context: BuildContext, artifacts: BuildArtifacts) => Promise<void> | void;

/** Hook called before server code bundling */
export type BeforeBundleHook = (context: BuildContext, config: ServerBundleConfig) => Promise<ServerBundleConfig> | ServerBundleConfig;

/** Hook called after server code bundling */
export type AfterBundleHook = (context: BuildContext, outputPath: string) => Promise<void> | void;

/** Hook for generating route information */
export type GenerateRoutesHook = (context: BuildContext) => Promise<RouteInfo[]> | RouteInfo[];

/** Hook for generating Build Output API v3 config */
export type GenerateConfigHook = (context: BuildContext, routes: RouteInfo[]) => Promise<OutputConfig> | OutputConfig;


/** Hook for generating server wrapper code */
export type GenerateServerWrapperHook = (context: BuildContext, config: ServerWrapperConfig) => Promise<string> | string;

/** Adapter hooks configuration */
export interface AdapterHooks {
  beforeBuild?: BeforeBuildHook;
  afterBuild?: AfterBuildHook;
  beforeBundle?: BeforeBundleHook;
  afterBundle?: AfterBundleHook;
  generateRoutes?: GenerateRoutesHook;
  generateConfig?: GenerateConfigHook;
  generateServerWrapper?: GenerateServerWrapperHook;
}

/** Framework adapter interface */
export interface FrameworkAdapter {
  name: string;
  detect: (context: BuildContext) => Promise<boolean> | boolean;
  getBuildArtifacts: (context: BuildContext) => Promise<BuildArtifacts> | BuildArtifacts;
  hooks?: AdapterHooks;
}

/** Core adapter plugin options */
export interface CoreAdapterOptions {
  verbose?: boolean;
  adapter?: FrameworkAdapter;
  hooks?: AdapterHooks;
  ssr?: boolean;
  postBuildAssetSync?: boolean;
}

/** Vite adapter plugin options */
export interface ViteAdapterOptions extends CoreAdapterOptions {
  clientBuildDir?: string;
  serverBuildDir?: string;
  serverEntry?: string;
}

/** React Router adapter options */
export interface ReactRouterAdapterOptions extends CoreAdapterOptions {}

/** TanStack Start adapter options */
export interface TanStackStartAdapterOptions extends CoreAdapterOptions {}

/** Factory function type for creating adapter plugins */
export type CreateAdapterPlugin = (options?: CoreAdapterOptions) => Plugin;
