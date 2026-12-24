/** Match the fnOS host markers used by its SDK, rather than all Android browsers. */
export function hasAndroidFnosTitlebar(userAgent:string){
  return /Android/i.test(userAgent)&&/\bFNApp(?:Type\/\w+|Ver\/[\d.]+)/i.test(userAgent);
}

/** Keep the same camera route for direct uploads and staged photos. */
export function useInPageCamera(userAgent: string) {
  return hasAndroidFnosTitlebar(userAgent) || /Android.*; wv\)/i.test(userAgent);
}
