/**
 * React key for a rendered child: its own id, so state follows the child when
 * the list is reordered. App authors can repeat an id; later ones get a suffix.
 */
export function childKey(items: ReadonlyArray<{ id?: string }> | undefined, index: number, prefix: string): string {
  const id = items?.[index]?.id;
  if (!items || !id) return `${prefix}-${index}`;
  return items.findIndex((item) => item.id === id) === index ? id : `${id}#${index}`;
}
