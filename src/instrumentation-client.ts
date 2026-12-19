/**
 * Extensions can tag the hidden Next metadata container before React attaches.
 * Remove only this injected marker, once, while leaving other mismatches visible.
 */
for (const element of document.querySelectorAll('div[bis_skin_checked="1"]')) {
  element.removeAttribute("bis_skin_checked");
}
