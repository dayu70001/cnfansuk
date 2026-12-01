export type CheckoutCountry = Readonly<{
  code: string;
  alpha3: string;
  name: string;
  aliases: readonly string[];
}>;

/** The existing Checkout shipping destinations. Search metadata never adds a destination. */
export const checkoutCountries: readonly CheckoutCountry[] = [
  { code: "AT", alpha3: "AUT", name: "Austria", aliases: ["Österreich", "Oesterreich"] },
  { code: "BE", alpha3: "BEL", name: "Belgium", aliases: ["Belgique", "België", "Belgie", "Belgien"] },
  { code: "BG", alpha3: "BGR", name: "Bulgaria", aliases: ["Bulgaria"] },
  { code: "HR", alpha3: "HRV", name: "Croatia", aliases: ["Hrvatska"] },
  { code: "CY", alpha3: "CYP", name: "Cyprus", aliases: ["Kypros"] },
  { code: "CZ", alpha3: "CZE", name: "Czechia", aliases: ["Czech Republic", "Czech"] },
  { code: "DK", alpha3: "DNK", name: "Denmark", aliases: ["Danmark"] },
  { code: "EE", alpha3: "EST", name: "Estonia", aliases: ["Eesti"] },
  { code: "FI", alpha3: "FIN", name: "Finland", aliases: ["Suomi"] },
  { code: "FR", alpha3: "FRA", name: "France", aliases: ["France"] },
  { code: "DE", alpha3: "DEU", name: "Germany", aliases: ["GER", "Deutschland"] },
  { code: "GR", alpha3: "GRC", name: "Greece", aliases: ["GRE", "Hellas", "Ellada"] },
  { code: "HU", alpha3: "HUN", name: "Hungary", aliases: ["Magyarország", "Magyarorszag"] },
  { code: "IE", alpha3: "IRL", name: "Ireland", aliases: ["Eire", "Éire", "Republic of Ireland"] },
  { code: "IT", alpha3: "ITA", name: "Italy", aliases: ["Italia"] },
  { code: "LV", alpha3: "LVA", name: "Latvia", aliases: ["LAT", "Latvija"] },
  { code: "LT", alpha3: "LTU", name: "Lithuania", aliases: ["LIT", "Lietuva"] },
  { code: "LU", alpha3: "LUX", name: "Luxembourg", aliases: ["Luxemburg", "Lëtzebuerg"] },
  { code: "MT", alpha3: "MLT", name: "Malta", aliases: ["Malta"] },
  { code: "MC", alpha3: "MCO", name: "Monaco", aliases: ["MON", "Principality of Monaco"] },
  { code: "NL", alpha3: "NLD", name: "Netherlands", aliases: ["NED", "Holland", "Nederland"] },
  { code: "NO", alpha3: "NOR", name: "Norway", aliases: ["Norge", "Noreg"] },
  { code: "PL", alpha3: "POL", name: "Poland", aliases: ["Polska"] },
  { code: "PT", alpha3: "PRT", name: "Portugal", aliases: ["POR", "Portugal"] },
  { code: "RO", alpha3: "ROU", name: "Romania", aliases: ["ROM", "România", "Romania"] },
  { code: "SK", alpha3: "SVK", name: "Slovakia", aliases: ["Slovensko", "Slovak Republic"] },
  { code: "SI", alpha3: "SVN", name: "Slovenia", aliases: ["SLO", "Slovenija"] },
  { code: "ES", alpha3: "ESP", name: "Spain", aliases: ["España", "Espana"] },
  { code: "SE", alpha3: "SWE", name: "Sweden", aliases: ["Sverige"] },
  { code: "CH", alpha3: "CHE", name: "Switzerland", aliases: ["SUI", "Swiss", "Schweiz", "Suisse", "Svizzera"] },
  {
    code: "GB",
    alpha3: "GBR",
    name: "United Kingdom",
    aliases: ["UK", "U.K.", "Britain", "Great Britain", "England", "Scotland", "Wales", "Northern Ireland"],
  },
  {
    code: "US",
    alpha3: "USA",
    name: "United States",
    aliases: ["U.S.", "U.S.A.", "America", "United States of America"],
  },
];

export const popularCheckoutCountryCodes = ["GB", "FR", "DE", "IT", "ES", "US"] as const;

export function normaliseCountrySearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, "");
}

function countrySearchRank(country: CheckoutCountry, query: string): number | null {
  const code = normaliseCountrySearch(country.code);
  const alpha3 = normaliseCountrySearch(country.alpha3);
  const name = normaliseCountrySearch(country.name);
  const aliases = country.aliases.map(normaliseCountrySearch);

  if (query === code) return 0;
  if (query === alpha3) return 1;
  if (aliases.includes(query)) return 2;
  if (query === name) return 3;
  if (name.startsWith(query)) return 4;
  if (name.includes(query)) return 5;
  if (aliases.some((alias) => alias.startsWith(query))) return 6;
  if (aliases.some((alias) => alias.includes(query))) return 7;
  return null;
}

export function searchCountries<TCountry extends CheckoutCountry>(countries: readonly TCountry[], value: string): TCountry[] {
  const query = normaliseCountrySearch(value);
  if (!query) return [...countries];

  return countries
    .map((country) => ({ country, rank: countrySearchRank(country, query) }))
    .filter((entry): entry is { country: TCountry; rank: number } => entry.rank !== null)
    .sort((left, right) => left.rank - right.rank || left.country.name.localeCompare(right.country.name))
    .map(({ country }) => country);
}

export function searchCheckoutCountries(value: string): CheckoutCountry[] {
  return searchCountries(checkoutCountries, value);
}

export function getCheckoutCountryName(countryCode: string): string {
  return checkoutCountries.find((country) => country.code === countryCode.trim().toUpperCase())?.name || "";
}
