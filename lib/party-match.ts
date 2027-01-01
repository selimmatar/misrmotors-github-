// Finding a customer or supplier from a name as someone types it (owner request 2027-01-01): the CEO often does
// not know how a customer is saved, so an Arabic name must find the English one and the other way round, words
// like «شركة» or "Co." do not count, and small spelling differences are forgiven. Used by the chats on the server
// and by the search box on a chat card, so both rank names the same way. Pure: no database, no screen.

export type Party = { id: number; name: string }
export type Ranked = Party & { score: number }
/** sure: one party clearly fits; otherwise the person picks (options = the best guesses, best first) */
export type PartyMatch = { sure: Party | null; options: Ranked[] }

// words that say what kind of company it is, not which one
const GENERIC = new Set(
  [
    "شركه", "شركة", "مؤسسه", "مؤسسة", "مجموعه", "مجموعة", "جروب", "مصنع", "ش", "م", "ذ", "ال",
    "co", "company", "corp", "corporation", "ltd", "limited", "llc", "inc", "sae", "s.a.e", "group", "grp", "the", "and", "for", "of", "&",
    "al", "el", "اند",
    // the country is in many names («توتال إيجيبت», "Toyota Egypt") and says nothing about which company it is
    "egypt", "misr", "masr", "مصر", "ايجيبت", "اجيبت",
  ].map((w) => w.toLowerCase()),
)

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"

/** lower case, one form for Arabic letters that are written several ways, no marks or punctuation */
export function normName(s: unknown): string {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "") // harakat, dagger alef, tatweel
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** the words that name the company: generic words dropped, «ال» / "al-" taken off the front */
export function nameWords(s: unknown): string[] {
  const out: string[] = []
  for (let w of normName(s).split(" ")) {
    if (!w || GENERIC.has(w)) continue
    if (/^(ال|لل)[\u0600-\u06FF]{2,}/.test(w)) w = w.slice(2)
    else if (/^(al|el)-?[a-z]{3,}/.test(w) && !/^(alex|ele|elite|elm|alpha|alli|allo|alt|alu)/.test(w)) w = w.replace(/^(al|el)-?/, "")
    if (w && !GENERIC.has(w)) out.push(w)
  }
  return out
}

// Arabic letters as the sounds they stand for, in the same small alphabet the English side is reduced to
const AR: Record<string, string> = {
  ب: "b", ت: "t", ث: "s", ج: "g", ح: "", خ: "k", د: "d", ذ: "s", ر: "r", ز: "s", س: "s", ش: "S", ص: "s", ض: "d", ط: "t", ظ: "s",
  غ: "g", ف: "f", ق: "k", ك: "k", ل: "l", م: "m", ن: "n", ه: "", پ: "b", چ: "g", ڤ: "f", گ: "g",
  // vowels and letters that often stand for vowels: dropped, as English short vowels are
  ا: "", و: "", ي: "", ع: "", ء: "",
}

/** a word reduced to its consonant sounds, the same for «مشهور» and "Mashhour" (both "mSr") */
export function skeleton(word: string): string {
  // letters (vowels as "_") first, so only letters written twice in a row become one ("bb" in Ghabbour, not the two t's of Toyota)
  let out = ""
  if (/[\u0600-\u06FF]/.test(word)) {
    const w = word.replace(/تش/g, "ش").replace(/ه$/, "")
    ;[...w].forEach((ch, i) => {
      if (i === 0 && (ch === "و" || ch === "ي")) out += ch === "و" ? "w" : "y"
      else out += AR[ch] === "" ? "_" : (AR[ch] ?? (/[a-z0-9]/.test(ch) ? ch : ""))
    })
  } else {
    const w = word
      .replace(/([a-gi-z])\1+/g, "$1")
      .replace(/ph/g, "f")
      .replace(/(sch|sh|ch)/g, "S")
      .replace(/kh/g, "k")
      .replace(/gh/g, "g")
      .replace(/th/g, "t")
      .replace(/dh/g, "d")
      .replace(/c(?=[eiy])/g, "s")
      .replace(/x/g, "ks")
      .replace(/h$/, "")
    ;[...w].forEach((ch, i) => {
      if (i === 0 && (ch === "w" || ch === "y")) out += ch
      else if ("aeiouywh".includes(ch)) out += "_"
      else out += ch === "c" || ch === "q" ? "k" : ch === "j" ? "g" : ch === "z" ? "s" : ch === "p" ? "b" : ch === "v" ? "f" : ch
    })
  }
  return out.replace(/(.)\1+/g, "$1").replace(/_/g, "")
}

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const keep = prev[j]
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1))
      diag = keep
    }
  }
  return prev[b.length]
}

const similar = (a: string, b: string) => (a.length && b.length ? 1 - editDistance(a, b) / Math.max(a.length, b.length) : 0)

/** how well one typed word fits one word of a saved name, 0..1 */
function wordScore(q: string, c: string): number {
  if (q === c) return 1
  if (q.length >= 3 && c.startsWith(q)) return 0.92
  const sq = skeleton(q)
  const sc = skeleton(c)
  if (!sq || !sc) return 0
  // two sounds are not much to go on ("tt" is Toyota, but also a typo of Total): a guess, not sure
  if (sq === sc) return sq.length >= 3 ? 0.9 : sq.length === 2 ? 0.8 : 0.6
  if (Math.min(sq.length, sc.length) < 3) return 0
  if (sc.startsWith(sq) || sq.startsWith(sc)) return 0.75
  const s = similar(sq, sc)
  return s >= 0.65 ? s * 0.85 : 0
}

/** how well a typed name fits a saved name, 0..1: every typed word should be in the saved name */
export function nameScore(typed: unknown, saved: unknown): number {
  const tq = normName(typed)
  const ts = normName(saved)
  if (!tq || !ts) return 0
  if (tq === ts) return 1
  const qw = nameWords(typed)
  const sw = nameWords(saved)
  if (!qw.length || !sw.length) return ts.includes(tq) ? 0.9 : 0
  if (qw.join(" ") === sw.join(" ")) return 0.98
  // word by word: each typed word against its best word in the saved name; initials ("GB") that fit nothing are left out
  const scored = qw.map((q) => ({ q, s: Math.max(0, ...sw.map((c) => wordScore(q, c))) })).filter((x) => x.s > 0 || x.q.length > 2)
  const per = scored.map((x) => x.s)
  const byWords = !per.length || per.some((x) => x === 0) ? 0 : per.reduce((a, b) => a + b, 0) / per.length
  // one real word fits well but another does not (often a translated word: "Nile projects" / «النيل للمشروعات»): a guess to offer, never sure
  const someWord = per.some((x) => x >= 0.88) && qw.some((q) => q.length > 2) ? 0.6 : 0
  // run together, for names split differently ("ExxonMobil" / «أكسون موبيل»)
  const jq = qw.map(skeleton).join("")
  const js = sw.map(skeleton).join("")
  const joined = jq.length >= 4 && js.length >= 4 ? (js === jq ? 0.9 : js.includes(jq) ? 0.8 : similar(jq, js) >= 0.75 ? similar(jq, js) * 0.85 : 0) : 0
  // a saved name with many more words fits a little less than one that is just the typed name
  const extra = Math.min(0.12, Math.max(0, sw.length - qw.length) * 0.04)
  const best = Math.max(byWords, joined)
  return best > 0 ? best - extra : someWord
}

/**
 * Ranks the parties for what was typed (and any other spellings of it, e.g. the same name in the other alphabet).
 * sure = the single clear fit, or null when the person should pick from the options.
 */
export function matchParty(parties: readonly Party[], typed: string | readonly string[], max = 6): PartyMatch {
  const asked = (Array.isArray(typed) ? typed : [typed]).map((s) => String(s ?? "").trim()).filter(Boolean)
  if (!asked.length) return { sure: null, options: [] }
  const ranked = parties
    .map((p) => ({ id: Number(p.id), name: String(p.name ?? "").trim(), score: Math.max(...asked.map((a) => nameScore(a, p.name))) }))
    .filter((p) => p.score >= 0.6)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
  const [best, next] = ranked
  const exact = ranked.filter((p) => p.score >= 0.98)
  const sure =
    exact.length === 1
      ? exact[0]
      : best && !exact.length && best.score >= 0.82 && (!next || next.score <= best.score - 0.12)
        ? best
        : null
  return { sure: sure ? { id: sure.id, name: sure.name } : null, options: ranked.slice(0, max) }
}

/** the search box on a card: parties whose name fits what is typed, best first (all of them for an empty box) */
export function searchParties(parties: readonly Party[], typed: string, max = 50): Party[] {
  const q = String(typed ?? "").trim()
  if (!q) return parties.slice(0, max)
  const plain = normName(q)
  return parties
    .map((p) => ({ p, s: normName(p.name).includes(plain) ? 1 : nameScore(q, p.name) }))
    .filter((x) => x.s >= 0.6)
    .sort((a, b) => b.s - a.s)
    .slice(0, max)
    .map((x) => x.p)
}
