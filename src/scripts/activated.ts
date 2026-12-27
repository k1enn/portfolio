// Resolves when the visitor really opens the page: now, or later when the browser prerendered it before the click.
export const activated = new Promise<void>((ok) => {
  if ((document as Document & { prerendering?: boolean }).prerendering) document.addEventListener("prerenderingchange", () => ok(), { once: true });
  else ok();
});
