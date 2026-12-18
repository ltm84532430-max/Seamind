// A posting list is only a candidate set. Verify the full substring so
// short CJK queries and punctuation retain native includes semantics.
export function substringIndex<T>(
  rows: readonly T[],
  fields: (row: T) => readonly (string | null | undefined)[],
) {
  const text = rows.map((item) =>
    fields(item)
      .filter(Boolean)
      .map((value) => value!.toLocaleLowerCase())
      .join('\0'),
  );
  const postings = new Map<string, number[]>();
  if (rows.length >= 256) {
    text.forEach((value, index) => {
      for (let i = 0; i + 2 < value.length; i++) {
        const key = value.slice(i, i + 3);
        const list = postings.get(key);
        if (!list) postings.set(key, [index]);
        else if (list[list.length - 1] !== index) list.push(index);
      }
    });
  }
  return (raw: string) => {
    const query = raw.trim().toLocaleLowerCase();
    if (!query) return rows.slice();
    let shortest: number[] | undefined;
    if (postings.size)
      for (let i = 0; i + 2 < query.length; i++) {
        const list = postings.get(query.slice(i, i + 3));
        if (!list) return [];
        if (!shortest || list.length < shortest.length) shortest = list;
      }
    return shortest
      ? shortest.filter((i) => text[i].includes(query)).map((i) => rows[i])
      : rows.filter((_, i) => text[i].includes(query));
  };
}
