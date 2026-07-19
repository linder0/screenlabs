/**
 * Resolve absolute filesystem paths for dropped/pasted/selected files. The path
 * bridge can be unavailable for an individual file, so failures are swallowed and
 * that file is skipped (empty results are filtered out).
 */
export function pathsFromFileList(files: File[]): string[] {
  return files
    .map((f) => {
      try {
        return window.media.getFilePath(f)
      } catch {
        return ''
      }
    })
    .filter(Boolean)
}
