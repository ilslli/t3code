const holdPage = (event: BeforeUnloadEvent) => event.preventDefault();

/**
 * While held, the browser asks before it reloads or closes the page. The listener exists only
 * then, because having one at all keeps a page out of the back/forward cache. Quitting the desktop
 * app never unloads the page, so its main process asks by itself and has to be told.
 */
export function holdPageForUnsavedChanges(unsaved: boolean): void {
  if (unsaved) window.addEventListener("beforeunload", holdPage);
  else window.removeEventListener("beforeunload", holdPage);
  void window.desktopBridge?.setUnsavedChanges?.(unsaved);
}
