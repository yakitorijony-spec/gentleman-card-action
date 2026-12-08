/** cards.json を、文字列と { text, gekiatsu, bonus } の混在から揃える。 */

export function normalizeCards(raw) {
  const fallback = raw.gekiatsuBonus ?? 3;
  const mapList = (list) =>
    list.map((item) => {
      if (typeof item === "string") return { text: item, gekiatsu: false, bonus: 0 };
      const gekiatsu = !!item.gekiatsu;
      return {
        text: item.text,
        gekiatsu,
        bonus: gekiatsu ? (item.bonus ?? fallback) : 0,
      };
    });
  return {
    gekiatsuBonus: fallback,
    nani: mapList(raw.nani),
    dou: mapList(raw.dou),
    meishi: mapList(raw.meishi),
  };
}

export function padCard(index) {
  return String(index + 1).padStart(2, "0");
}

export function naniPairId(nani, noun) {
  return `w${padCard(nani)}-n${padCard(noun)}`;
}

export function douPairId(dou, noun) {
  return `d${padCard(dou)}-n${padCard(noun)}`;
}
