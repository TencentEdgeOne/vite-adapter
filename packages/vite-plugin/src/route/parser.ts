/**
 * Route Parser - Parse routes from various sources
 */

import path from "path";
import { pathToFileURL } from "url";
import type { RouteInfo, Logger } from "../types.js";
import { pathExists, readFile, listFiles, normalizeRoutePath } from "../utils.js";
import type {
  RouteNode,
  RouteParserConfig,
  RouteTreeParserOptions,
  RouteSource,
  FlattenRouteTreeOptions,
  InternalRouteInfo,
} from "./types.js";

const DEFAULT_PARSER_CONFIG: Required<RouteParserConfig> = {
  paramPattern: /^\$/,
  paramReplacement: ":",
  indexFiles: ["index"],
  layoutFiles: ["__root", "_root", "_layout", "__layout"],
  extensions: [".tsx", ".ts", ".jsx", ".js"],
};

export function parseRouteTreeContent(
  content: string,
  options: RouteTreeParserOptions = {}
): InternalRouteInfo[] {
  const {
    pathPattern = /path:\s*['"]([^'"]+)['"]/g,
    fullPathPattern = /fullPath:\s*['"]([^'"]+)['"]/g,
  } = options;

  const routes: InternalRouteInfo[] = [];
  const seenPaths = new Set<string>();

  const fullPathMatches = content.matchAll(fullPathPattern);
  for (const match of fullPathMatches) {
    const routePath = normalizeRoutePath(match[1]);
    if (!seenPaths.has(routePath)) {
      seenPaths.add(routePath);
      routes.push({ id: routePath, path: routePath, fullPath: routePath, filePath: "", isStatic: false });
    }
  }

  if (routes.length === 0) {
    const pathMatches = content.matchAll(pathPattern);
    for (const match of pathMatches) {
      const routePath = normalizeRoutePath(match[1]);
      if (!seenPaths.has(routePath)) {
        seenPaths.add(routePath);
        routes.push({ id: routePath, path: routePath, fullPath: routePath, filePath: "", isStatic: false });
      }
    }
  }

  return routes;
}

export async function parseRouteTreeFile(
  projectRoot: string,
  candidatePaths: string[],
  options: RouteTreeParserOptions = {},
  logger?: Logger
): Promise<InternalRouteInfo[]> {
  for (const relativePath of candidatePaths) {
    const fullPath = path.join(projectRoot, relativePath);
    if (await pathExists(fullPath)) {
      try {
        const content = await readFile(fullPath);
        const routes = parseRouteTreeContent(content, options);
        if (routes.length > 0) {
          logger?.verbose(`Parsed ${routes.length} routes from ${relativePath}`);
          return routes;
        }
      } catch (error) {
        logger?.verbose(`Failed to parse route tree from ${relativePath}: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
    }
  }
  return [];
}

export async function scanRoutesDirectory(
  dir: string,
  basePath: string = "/",
  config: RouteParserConfig = {}
): Promise<InternalRouteInfo[]> {
  const mergedConfig = { ...DEFAULT_PARSER_CONFIG, ...config };
  const routes: InternalRouteInfo[] = [];

  try {
    const files = await listFiles(dir);

    for (const file of files) {
      const ext = path.extname(file);
      if (!mergedConfig.extensions.includes(ext)) continue;

      const fileName = file.replace(ext, "");
      if (mergedConfig.layoutFiles.includes(fileName)) continue;

      let routePath = fileName;
      if (mergedConfig.indexFiles.includes(fileName)) routePath = "";

      if (mergedConfig.paramPattern) {
        routePath = routePath.replace(mergedConfig.paramPattern, mergedConfig.paramReplacement);
      }

      routePath = routePath.replace(/\$$/, "*");

      const fullPath = basePath === "/" && routePath === "" ? "/" : normalizeRoutePath(`${basePath}/${routePath}`);

      routes.push({ id: fullPath, path: routePath || "/", fullPath, filePath: path.join(dir, file), isStatic: false });
    }
  } catch (error) {
    if (error instanceof Error && !error.message.includes("ENOENT")) {
      console.warn(`[route-parser] Failed to scan directory ${dir}: ${error.message}`);
    }
  }

  return routes;
}

export async function scanRoutesFromDirectories(
  projectRoot: string,
  candidateDirs: string[],
  config: RouteParserConfig = {},
  logger?: Logger
): Promise<InternalRouteInfo[]> {
  for (const relativeDir of candidateDirs) {
    const dir = path.join(projectRoot, relativeDir);
    if (await pathExists(dir)) {
      const routes = await scanRoutesDirectory(dir, "/", config);
      if (routes.length > 0) {
        logger?.verbose(`Scanned ${routes.length} routes from ${relativeDir}`);
        return routes;
      }
    }
  }
  return [];
}

export async function loadServerBuildRoutes<T = unknown>(
  serverEntryPath: string,
  logger?: Logger
): Promise<T | null> {
  try {
    const fileUrl = pathToFileURL(serverEntryPath).href;
    const serverBuild = await import(`${fileUrl}?t=${Date.now()}`);
    logger?.verbose(`Loaded server build from ${serverEntryPath}`);
    return serverBuild as T;
  } catch (error) {
    logger?.verbose(`Failed to load server build: ${error}`);
    return null;
  }
}

export function flattenRouteTree(
  routes: Record<string, RouteNode>,
  options: FlattenRouteTreeOptions = {}
): RouteInfo[] {
  const {
    parentPath = "",
    isSSR = true,
    isSpaMode = false,
    skipRootId = "root",
    onRouteProcessed,
    isStaticRoute,
  } = options;

  const routeList: RouteInfo[] = [];
  const processedPaths = new Set<string>();

  function processRoute(route: RouteNode, currentParentPath: string): void {
    if (route.id === skipRootId) {
      route.children?.forEach(child => processRoute(child, currentParentPath));
      return;
    }

    const routePath = calculateRoutePath(route, currentParentPath);
    // Pathless layouts and index routes share their parent's path: emit the
    // path once, but always descend so nested routes are not lost.
    if (!processedPaths.has(routePath)) {
      processedPaths.add(routePath);

      const isStatic = isStaticRoute
        ? isStaticRoute(route, isSSR, isSpaMode)
        : determineIsStatic(route, isSSR, isSpaMode);

      routeList.push({ path: routePath, isStatic, srcRoute: routePath });

      if (onRouteProcessed) {
        routeList.push(...onRouteProcessed(route, routePath, isStatic));
      }
    }

    route.children?.forEach(child => processRoute(child, routePath));
  }

  Object.values(toRouteTree(routes)).forEach(route => processRoute(route, parentPath));

  return routeList;
}

/**
 * Normalize a route manifest into a tree.
 *
 * Server build manifests (e.g. React Router `build.routes`) are flat maps that
 * link routes through `parentId` instead of `children`. Without nesting, child
 * paths would be resolved against the wrong parent.
 */
function toRouteTree(routes: Record<string, RouteNode>): RouteNode[] {
  const nodes = Object.values(routes);
  const isFlat =
    nodes.some(route => route.parentId !== undefined) &&
    nodes.every(route => !route.children || route.children.length === 0);
  if (!isFlat) return nodes;

  const copies = new Map<string, RouteNode>(
    nodes.map(route => [route.id, { ...route, children: [] }])
  );
  const roots: RouteNode[] = [];
  for (const node of copies.values()) {
    const parent = node.parentId ? copies.get(node.parentId) : undefined;
    if (parent) parent.children!.push(node);
    else roots.push(node);
  }
  return roots;
}

function calculateRoutePath(route: RouteNode, parentPath: string): string {
  if (route.index) return parentPath || "/";
  if (!route.path) return parentPath || "/";
  if (route.path.startsWith("/")) return normalizeRoutePath(route.path);

  const fullPath = parentPath === "/" ? `/${route.path}` : `${parentPath}/${route.path}`;
  return normalizeRoutePath(fullPath);
}

function determineIsStatic(route: RouteNode, isSSR: boolean, isSpaMode: boolean): boolean {
  if (isSpaMode || !isSSR) return true;
  if (route.hasClientLoader && !route.hasLoader) return true;
  return false;
}

export async function parseRoutesFromSources(
  projectRoot: string,
  sources: RouteSource[],
  options: { isSSR?: boolean; logger?: Logger } = {}
): Promise<RouteInfo[]> {
  const { isSSR = true, logger } = options;

  for (const source of sources) {
    let routes: RouteInfo[] = [];

    switch (source.type) {
      case "serverBuild": {
        const serverBuild = await loadServerBuildRoutes<{ routes?: Record<string, RouteNode> }>(source.serverEntry, logger);
        if (serverBuild?.routes) {
          routes = source.transform ? source.transform(serverBuild.routes) : flattenRouteTree(serverBuild.routes, { isSSR });
        }
        break;
      }

      case "routeTree": {
        routes = await parseRouteTreeFile(projectRoot, source.paths, source.parserOptions, logger);
        break;
      }

      case "directory": {
        routes = await scanRoutesFromDirectories(projectRoot, source.paths, source.config, logger);
        break;
      }
    }

    if (routes.length > 0) return routes;
  }

  return [];
}

export function toRouteInfo(internal: InternalRouteInfo): RouteInfo {
  return { path: internal.path, isStatic: internal.isStatic, srcRoute: internal.srcRoute };
}

export function toRouteInfoArray(internals: InternalRouteInfo[]): RouteInfo[] {
  return internals.map(toRouteInfo);
}
