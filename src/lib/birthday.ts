// Birthday helpers: compute days-until-next-birthday and surface display labels.
// Used by the CRM to power filters, badges, and the birthday widget.

export type BirthdayInfo = {
  /** Days from today (in local time) until the next occurrence of the birthday. 0 = today. */
  daysUntil: number;
  /** True when the birthday is today. */
  isToday: boolean;
  /** True when the birthday is within the next 7 days (excluding today). */
  isThisWeek: boolean;
  /** True when within the next 14 days, including today. */
  isUpcoming: boolean;
  /** Short human label: "Hoy", "Mañana", "En 3 días", "El 12 de mar". */
  label: string;
  /** Age the client will turn on the next birthday, when DOB year is known. */
  turning: number | null;
};

const MONTHS_ES = [
  "ene", "feb", "mar", "abr", "may", "jun",
  "jul", "ago", "sep", "oct", "nov", "dic",
];

export function getBirthdayInfo(dob: string | null | undefined): BirthdayInfo | null {
  if (!dob) return null;
  // Parse as local date (YYYY-MM-DD) to avoid TZ shifting the day.
  const parts = dob.slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [year, month, day] = parts;

  const today = new Date();
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let next = new Date(today.getFullYear(), month - 1, day);
  if (next.getTime() < todayMidnight.getTime()) {
    next = new Date(today.getFullYear() + 1, month - 1, day);
  }
  const daysUntil = Math.round((next.getTime() - todayMidnight.getTime()) / 86_400_000);

  const isToday = daysUntil === 0;
  const isThisWeek = daysUntil > 0 && daysUntil <= 7;
  const isUpcoming = daysUntil >= 0 && daysUntil <= 14;

  let label: string;
  if (isToday) label = "🎂 Hoy";
  else if (daysUntil === 1) label = "Mañana";
  else if (daysUntil <= 7) label = `En ${daysUntil} días`;
  else label = `${day} ${MONTHS_ES[month - 1]}`;

  const turning = year > 1900 ? next.getFullYear() - year : null;

  return { daysUntil, isToday, isThisWeek, isUpcoming, label, turning };
}

/** Default WhatsApp birthday template — premium, friendly, on-brand. */
export function birthdayWhatsappMessage(name: string): string {
  const first = name.split(/\s+/)[0] ?? name;
  return (
    `🎂 ¡Feliz cumpleaños, ${first}! ` +
    `Para celebrarlo te tenemos un regalo en Premium Barber & Atelier. ` +
    `Reserva tu cita esta semana y recibe un detalle especial de la casa. ` +
    `Que tengas un día increíble. ✨`
  );
}

export function whatsappLinkWithMessage(phone: string | null | undefined, message: string): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  const withCC = digits.length <= 9 ? `506${digits}` : digits;
  return `https://wa.me/${withCC}?text=${encodeURIComponent(message)}`;
}
