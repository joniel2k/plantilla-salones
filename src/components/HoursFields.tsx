/** One row per weekday with from/to times. Empty = not working that day. */
export function HoursFields({ locale, prefix, rows }: { locale: string; prefix: string; rows: { weekday: number; from: string; to: string }[] }) {
  const name = (d: number) => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, d)));
  return (
    <table>
      <tbody>
        {[1, 2, 3, 4, 5, 6, 7].map((d) => {
          const r = rows.find((x) => x.weekday === d);
          return (
            <tr key={d}>
              <td>{name(d)}</td>
              <td><input type="time" name={`${prefix}${d}_from`} defaultValue={r?.from ?? ''} step={300} /></td>
              <td><input type="time" name={`${prefix}${d}_to`} defaultValue={r?.to ?? ''} step={300} /></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
