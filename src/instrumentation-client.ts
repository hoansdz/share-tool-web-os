/**
 * Extensions can tag the hidden Next metadata container before React attaches.
 * Also handle late attributes and pre-marked nodes during startup.
 */
const marker = "bis_skin_checked";
const selector = 'div[bis_skin_checked="1"]';

function cleanTree(root: Document | Element) {
  if (root instanceof Element && root.matches(selector)) root.removeAttribute(marker);
  for (const child of root.querySelectorAll(selector)) child.removeAttribute(marker);
}

cleanTree(document);
const observer = new MutationObserver((records) => {
  for (const record of records) {
    if (record.type === "attributes") {
      if (record.target instanceof Element && record.target.matches(selector)) {
        record.target.removeAttribute(marker);
      }
      continue;
    }
    for (const node of record.addedNodes) {
      if (node instanceof Element) cleanTree(node);
    }
  }
});
observer.observe(document.documentElement, {
  subtree: true,
  childList: true,
  attributeFilter: [marker],
});
window.setTimeout(() => observer.disconnect(), 5000);
