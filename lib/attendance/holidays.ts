// Egypt's official holidays with a fixed date, offered to the CEO to add for a year (spec §4 rule 1: the CEO
// confirms). Eid and the other Islamic holidays follow the moon and the government's yearly decree, so they are not
// guessed: the CEO adds them when announced. Sham El-Nessim is the Monday after Orthodox Easter (computed).

const FIXED: [string, string][] = [
  ["01-07", "عيد الميلاد المجيد"],
  ["01-25", "عيد الشرطة وثورة ٢٥ يناير"],
  ["04-25", "عيد تحرير سيناء"],
  ["05-01", "عيد العمال"],
  ["06-30", "ذكرى ثورة ٣٠ يونيو"],
  ["07-23", "ذكرى ثورة ٢٣ يوليو"],
  ["10-06", "عيد القوات المسلحة"],
]

/** Orthodox Easter Sunday (Gregorian date), valid 1900–2099. */
export function orthodoxEaster(year: number): string {
  const a = year % 4
  const b = year % 7
  const c = year % 19
  const d = (19 * c + 15) % 30
  const e = (2 * a + 4 * b - d + 34) % 7
  const month = Math.floor((d + e + 114) / 31)
  const dayOfMonth = ((d + e + 114) % 31) + 1
  const julian = Date.UTC(year, month - 1, dayOfMonth)
  return new Date(julian + 13 * 86400000).toISOString().slice(0, 10)
}

export function suggestedHolidays(year: number): { day: string; name: string }[] {
  const easter = orthodoxEaster(year)
  const shamElNessim = new Date(Date.parse(`${easter}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
  return [...FIXED.map(([md, name]) => ({ day: `${year}-${md}`, name })), { day: shamElNessim, name: "شم النسيم" }].sort((x, y) =>
    x.day.localeCompare(y.day),
  )
}
