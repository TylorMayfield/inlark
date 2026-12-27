/** Whether this bundle was built for the Tauri desktop app rather than the browser sample. */
export const isTauriPreview =
  typeof __INLARK_TAURI_PREVIEW__ !== 'undefined' && __INLARK_TAURI_PREVIEW__
