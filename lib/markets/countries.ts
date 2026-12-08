/**
 * ISO 3166-1 alpha-2 codes, for the residence picker. Names come from the
 * browser's own Intl.DisplayNames (countryName in ./geo), so there is no
 * name table to keep up to date. Client-safe.
 */
const CODES =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT " +
  "MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG " +
  "UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW";

export const COUNTRY_CODES: readonly string[] = CODES.split(" ");

/** Fold accents and case, so "cote" finds "Côte d’Ivoire" and "turkiye" finds "Türkiye". */
export function foldName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .trim();
}

export interface CountryOption {
  code: string;
  name: string;
}

/**
 * Options matching a query, best first: a code typed exactly ("DE"), then
 * names that start with the query ("indi" → India), then names with a word
 * that does ("British Indian Ocean Territory"), then names that contain it.
 */
export function searchCountries(options: readonly CountryOption[], query: string, limit = 60): CountryOption[] {
  const q = foldName(query);
  if (!q) return options.slice(0, limit);
  const exact: CountryOption[] = [];
  const starts: CountryOption[] = [];
  const word: CountryOption[] = [];
  const contains: CountryOption[] = [];
  for (const o of options) {
    const n = foldName(o.name);
    if (q.length === 2 && o.code.toLowerCase() === q) exact.push(o);
    else if (n.startsWith(q)) starts.push(o);
    else if (n.split(/[\s-]+/).some((w) => w.startsWith(q))) word.push(o);
    else if (n.includes(q)) contains.push(o);
  }
  return [...exact, ...starts, ...word, ...contains].slice(0, limit);
}
