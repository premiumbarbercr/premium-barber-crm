// Bilingual option lists for style references.
// Storage rule: only the English `value` is persisted; labels are presentation-only.

export type BilingualOption = {
  value: string;
  label_en: string;
  label_es: string;
};

export const STYLE_CATEGORIES: BilingualOption[] = [
  { value: "fade", label_en: "Fade", label_es: "Degradado" },
  { value: "textured_crop", label_en: "Textured crop", label_es: "Crop texturizado" },
  { value: "buzz", label_en: "Buzz", label_es: "Rapado" },
  { value: "crew", label_en: "Crew cut", label_es: "Corte cadete" },
  { value: "long", label_en: "Long", label_es: "Largo" },
  { value: "pompadour", label_en: "Pompadour", label_es: "Tupé" },
  { value: "quiff", label_en: "Quiff", label_es: "Quiff" },
  { value: "side_part", label_en: "Side part", label_es: "Raya al lado" },
  { value: "slick_back", label_en: "Slick back", label_es: "Hacia atrás" },
  { value: "undercut", label_en: "Undercut", label_es: "Undercut" },
  { value: "natural", label_en: "Natural", label_es: "Natural" },
  { value: "classic", label_en: "Classic", label_es: "Clásico" },
  { value: "color", label_en: "Color", label_es: "Color" },
];

export const STYLE_LENGTHS: BilingualOption[] = [
  { value: "short", label_en: "Short", label_es: "Corto" },
  { value: "medium", label_en: "Medium", label_es: "Medio" },
  { value: "long", label_en: "Long", label_es: "Largo" },
  { value: "any", label_en: "Any", label_es: "Cualquiera" },
];

export const STYLE_TEXTURES: BilingualOption[] = [
  { value: "straight", label_en: "Straight", label_es: "Liso" },
  { value: "wavy", label_en: "Wavy", label_es: "Ondulado" },
  { value: "curly", label_en: "Curly", label_es: "Rizado" },
  { value: "coily", label_en: "Coily", label_es: "Afro" },
  { value: "any", label_en: "Any", label_es: "Cualquiera" },
];

export const STYLE_COLORS: BilingualOption[] = [
  { value: "none", label_en: "None", label_es: "Ninguno" },
  { value: "natural", label_en: "Natural", label_es: "Natural" },
  { value: "modern", label_en: "Modern", label_es: "Moderno" },
  { value: "bold", label_en: "Bold", label_es: "Atrevido" },
  { value: "any", label_en: "Any", label_es: "Cualquiera" },
];

export const STYLE_DENSITIES: BilingualOption[] = [
  { value: "low", label_en: "Low", label_es: "Baja" },
  { value: "medium", label_en: "Medium", label_es: "Media" },
  { value: "high", label_en: "High", label_es: "Alta" },
  { value: "any", label_en: "Any", label_es: "Cualquiera" },
];

export const STYLE_HAIRLINES: BilingualOption[] = [
  { value: "normal", label_en: "Normal", label_es: "Normal" },
  { value: "receding", label_en: "Receding", label_es: "Entradas" },
  { value: "any", label_en: "Any", label_es: "Cualquiera" },
];

export const STYLE_REALISMS: BilingualOption[] = [
  { value: "realistic", label_en: "Realistic", label_es: "Realista" },
  { value: "idealized", label_en: "Idealized", label_es: "Idealizado" },
];

export function formatBilingual(opt: BilingualOption | undefined, lang: "es" | "en"): string {
  if (!opt) return "";
  return lang === "es"
    ? `${opt.label_en} (${opt.label_es})`
    : `${opt.label_en} (${opt.label_es})`;
}

export function findOption(list: BilingualOption[], value: string): BilingualOption | undefined {
  return list.find((o) => o.value === value);
}

export function labelFor(list: BilingualOption[], value: string, lang: "es" | "en" = "es"): string {
  const opt = findOption(list, value);
  if (!opt) return value;
  return lang === "es" ? opt.label_es : opt.label_en;
}
