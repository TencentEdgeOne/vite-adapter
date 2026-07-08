/**
 * Route Module - Unified exports for route parsing utilities
 */

export type {
  RouteNode,
  RouteParserConfig,
  RouteTreeParserOptions,
  ServerBuildRouteSource,
  RouteTreeFileSource,
  DirectoryScanSource,
  RouteSource,
  FlattenRouteTreeOptions,
  InternalRouteInfo,
} from "./types.js";

export {
  type RouteSyntax,
  type RouteToRegexOptions,
  isDynamicRoute,
  isCatchAllRoute,
  routeToRegex,
  addRegexToRoutes,
  convertRoutesToOutputRoutes,
  sortRoutesByPriority,
} from "./regex.js";

export {
  parseRouteTreeContent,
  parseRouteTreeFile,
  scanRoutesDirectory,
  scanRoutesFromDirectories,
  loadServerBuildRoutes,
  flattenRouteTree,
  parseRoutesFromSources,
  toRouteInfo,
  toRouteInfoArray,
} from "./parser.js";
