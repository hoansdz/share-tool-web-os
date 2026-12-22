/** Lower-case and drop Vietnamese marks so "dong ho" finds "Đồng hồ". */
export function foldSearchText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/đ/g, "d");
}
